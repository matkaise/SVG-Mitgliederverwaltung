import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { openDatabase } from './db.mjs';
import { handleMcp } from './mcp.mjs';
import { createStore } from './store.mjs';
import { AppError } from './values.mjs';

process.umask(0o077);
const port = Number(process.env.PORT || 3000);
const publicDir = resolve('./dist');
const db = openDatabase(resolve(process.env.DATA_DIR || './data'));
const store = createStore(db);
const agentToken = process.env.AGENT_TOKEN || '';
if (agentToken && agentToken.length < 32) throw new Error('AGENT_TOKEN braucht mindestens 32 Zeichen.');

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://localhost');
    const path = url.pathname; const method = request.method;
    if (path === '/api/health') return json(response, 200, { ok: true });
    if (path === '/mcp') return await mcp(request, response);
    if (!localHost(request.headers.host)) return json(response, 403, { error: 'Diese Adresse ist nicht freigegeben.' });
    if (!authorized(request)) return unauthorized(response);
    if (!path.startsWith('/api/')) return staticFile(path, response);
    // Fremde Webseiten dürfen über den Browser im Heimnetz nichts ändern. Sec-Fetch-Site fehlt bei http, Origin nicht.
    if (method !== 'GET' && foreignOrigin(request)) return json(response, 403, { error: 'Aufruf von fremder Seite abgelehnt.' });

    const [, , resource, id, action] = path.split('/').map(decodeURIComponent);
    const route = `${method} ${resource}${id ? '/:id' : ''}${action ? `/${action}` : ''}`;
    switch (route) {
      case 'GET members': return json(response, 200, { members: url.searchParams.has('deleted') ? store.listDeleted() : store.listMembers() });
      case 'POST members': return json(response, 201, store.createMember(await bodyJson(request), 'app'));
      case 'PUT members/:id': {
        const { expectedUpdatedAt, ...input } = await bodyJson(request);
        const { members, changeId } = store.updateMembers([id], input, 'app', { expectedUpdatedAt });
        return json(response, 200, { member: members[0], changeId });
      }
      case 'DELETE members/:id': return json(response, 200, store.setArchived(id, true, 'app'));
      case 'POST members/:id/restore': return json(response, 200, store.setArchived(id, false, 'app'));
      case 'POST members/:id/purge': return json(response, 200, store.purgeMember(id, (await bodyJson(request)).confirmation, 'app'));
      case 'GET contribution-types': return json(response, 200, { contributionTypes: store.listTypes() });
      case 'POST contribution-types': { const { code: _code, ...input } = await bodyJson(request); return json(response, 200, store.saveType(input, 'app')); }
      case 'PUT contribution-types/:id': return json(response, 200, store.saveType({ ...await bodyJson(request), code: id }, 'app'));
      case 'DELETE contribution-types/:id': return json(response, 200, store.deleteType(id, 'app'));
      case 'GET changes': return json(response, 200, store.listChanges({ beforeId: Number(url.searchParams.get('beforeId')) || undefined }));
      case 'GET changes/:id': return json(response, 200, store.getChange(Number(id)));
      case 'POST changes/:id/undo': return json(response, 200, store.undoChange(Number(id), 'app'));
      case 'GET runs': return json(response, 200, store.listRuns());
      case 'POST runs': return json(response, 200, store.createRun(await bodyJson(request), 'app'));
      case 'GET runs/:id': return json(response, 200, store.getRun(id));
      case 'POST runs/:id/payments': { const { members, ...input } = await bodyJson(request); return json(response, 200, store.setPayments(id, members, input, 'app')); }
      case 'POST runs/:id/sepa': {
        const { xml, messageId } = store.sepaFile(id, 'app');
        response.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${messageId}.xml"`, 'Content-Length': Buffer.byteLength(xml) });
        return response.end(xml);
      }
      case 'GET statistics': return json(response, 200, store.getStatistics(url.searchParams.get('date') || undefined));
      case 'GET anniversaries': return json(response, 200, store.getAnniversaries(url.searchParams.get('year') || undefined));
      case 'POST members/:id/honors': { const { years, year } = await bodyJson(request); return json(response, 200, store.recordHonor(id, years, year, 'app')); }
      case 'GET letter-templates': return json(response, 200, store.listTemplates());
      case 'POST letter-templates': { const { id: _id, ...input } = await bodyJson(request); return json(response, 201, store.saveTemplate(input, 'app')); }
      case 'PUT letter-templates/:id': return json(response, 200, store.saveTemplate({ ...await bodyJson(request), id }, 'app'));
      case 'DELETE letter-templates/:id': return json(response, 200, store.deleteTemplate(id, 'app'));
      case 'GET letters': return json(response, 200, store.listLetters());
      case 'POST letters': return json(response, 201, store.createLetters(await bodyJson(request), 'app'));
      case 'DELETE letters/:id': return json(response, 200, store.deleteLetter(id, 'app'));
      case 'GET letters/:id/print': { const page = store.printLetters(id); response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end(page); }
      case 'GET settings': return json(response, 200, { settings: store.getSettings() });
      case 'PUT settings': return json(response, 200, store.updateSettings(await bodyJson(request), 'app'));
      default:
    }
    return json(response, 404, { error: 'Nicht gefunden.' });
  } catch (error) {
    if (error instanceof AppError) return json(response, error.status, { error: error.message });
    if (error instanceof SyntaxError || error instanceof URIError) return json(response, 400, { error: 'Ungültige Anfrage.' });
    console.error(error);
    if (response.headersSent) return response.end();
    return json(response, 500, { error: 'Interner Fehler.' });
  }
});

server.listen(port, '0.0.0.0', () => console.log(`GUT Vereinsverwaltung listening on :${port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.closeAllConnections(); server.close(() => { db.close(); process.exit(0); }); });

// Nur für das NAS-Sammelportal. Browser haben hier nichts zu suchen.
async function mcp(request, response) {
  if (!agentToken) return json(response, 503, { error: 'Agentenzugriff ist nicht eingerichtet.' });
  if (!safeEqual(request.headers.authorization || '', `Bearer ${agentToken}`)) { response.setHeader('WWW-Authenticate', 'Bearer'); return json(response, 401, { error: 'Nicht berechtigt.' }); }
  if (request.headers.origin || request.headers['sec-fetch-site']) return json(response, 403, { error: 'Browser-Zugriff abgelehnt.' });
  if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return json(response, 405, { error: 'Nur POST.' }); }
  const reply = handleMcp(store, await bodyJson(request));
  if (!reply) { response.writeHead(202); return response.end(); }
  return json(response, 200, reply);
}

async function bodyJson(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 1_000_000) throw new AppError('Die Anfrage ist zu groß.', 413); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
function json(response, status, value) { const body = JSON.stringify(value); response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }); response.end(body); }
function authorized(request) {
  const expectedUser = process.env.ADMIN_USER; const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!expectedUser || !expectedPassword) return true;
  const [scheme, token] = (request.headers.authorization || '').split(' ');
  if (scheme !== 'Basic' || !token) return false;
  const provided = Buffer.from(token, 'base64').toString('utf8');
  return safeEqual(provided, `${expectedUser}:${expectedPassword}`);
}
// Ohne Anmeldung schützt das vor DNS-Rebinding: Öffentliche Domains zeigen nie auf diese App.
function localHost(host = '') {
  const name = host.toLowerCase().replace(/:\d+$/, '');
  return /^\d+\.\d+\.\d+\.\d+$/.test(name) || /^\[[0-9a-f:.]+\]$/.test(name) || /^[a-z0-9-]+$/.test(name) || /\.(local|lan|home|internal|localhost|fritz\.box|home\.arpa)$/.test(name);
}
function foreignOrigin(request) {
  const { origin, host } = request.headers;
  if (origin) { try { return new URL(origin).host !== host; } catch { return true; } }
  return !['same-origin', 'none', undefined].includes(request.headers['sec-fetch-site']);
}
function safeEqual(a, b) { const left = Buffer.from(a); const right = Buffer.from(b); return left.length === right.length && timingSafeEqual(left, right); }
function unauthorized(response) { response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="GUT Vereinsverwaltung", charset="UTF-8"' }); response.end('Anmeldung erforderlich'); }
function staticFile(pathname, response) {
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = normalize(join(publicDir, requested));
  const file = candidate.startsWith(`${publicDir}/`) && existsSync(candidate) && statSync(candidate).isFile() ? candidate : join(publicDir, 'index.html');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
  response.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable' });
  createReadStream(file).pipe(response);
}
