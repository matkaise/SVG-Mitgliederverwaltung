import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { openDatabase } from './db.mjs';
import { handleMcp } from './mcp.mjs';
import { createStore, toMember } from './store.mjs';
import { AppError, date, iban, validIban } from './values.mjs';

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
    if (!authorized(request)) return unauthorized(response);
    if (!path.startsWith('/api/')) return staticFile(path, response);
    // Der Browser schickt das gespeicherte Passwort auch bei Aufrufen fremder Seiten mit.
    if (method !== 'GET' && !['same-origin', 'none', undefined].includes(request.headers['sec-fetch-site'])) return json(response, 403, { error: 'Aufruf von fremder Seite abgelehnt.' });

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
      case 'GET settings': return json(response, 200, { settings: store.getSettings() });
      case 'PUT settings': return json(response, 200, store.updateSettings(await bodyJson(request), 'app'));
      default:
    }
    if (method === 'POST' && path === '/api/export/sepa') return await exportSepa(request, response);
    if (method === 'GET' && path === '/api/spg/status') return await spgStatus(response);
    if (method === 'POST' && path === '/api/spg/import') return await importSpgMembers(response);
    if (method === 'POST' && path === '/api/export/spg-backup') return await exportSpgBackup(response);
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

async function exportSepa(request, response) {
  const body = await bodyJson(request);
  const collectionDate = date(body.collectionDate);
  const format = body.format === 'pain.008.001.02' ? body.format : 'pain.008.001.08';
  if (!collectionDate) return json(response, 400, { error: 'Einzugsdatum fehlt oder ist ungültig.' });
  const { sepaMessagePrefix: prefix, ...settings } = store.getSettings();
  const members = store.sepaCandidates().map(toMember);
  try {
    const output = createSepaXml({ members, settings: { ...settings, prefix }, collectionDate, format });
    response.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${output.messageId}.xml"`, 'Content-Length': Buffer.byteLength(output.xml) });
    response.end(output.xml);
  } catch (error) {
    return json(response, 400, { error: error instanceof Error ? error.message : 'SEPA-Export fehlgeschlagen.' });
  }
}

async function bridgeStatus() {
  const base = process.env.SPG_BRIDGE_URL?.replace(/\/$/, '');
  const token = process.env.SPG_BRIDGE_TOKEN;
  if (!base || !token) return { connected: false, compatible: false, reason: 'Die Windows-SPG-Brücke ist noch nicht konfiguriert.' };
  try {
    const result = await fetch(`${base}/api/health`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (!result.ok) return { connected: false, compatible: false, reason: `Brücke antwortet mit HTTP ${result.status}.` };
    const data = await result.json();
    const compatible = data.compatible === true
      && data.sqlServerMajor === data.expectedSqlServerMajor
      && data.databaseVersion === data.expectedDatabaseVersion
      && data.mandant === 'GUT';
    return { ...data, connected: true, compatible, writeCompatible: Boolean(compatible && data.writeCompatible), reason: compatible ? null : 'SQL-Server-Version, Datenbankformat oder Mandant stimmen nicht mit der geprüften SPG-Sicherung überein.' };
  } catch {
    return { connected: false, compatible: false, reason: 'Die Windows-SPG-Brücke ist nicht erreichbar.' };
  }
}

async function spgStatus(response) {
  const status = await bridgeStatus();
  return json(response, status.compatible ? 200 : 503, status);
}

async function importSpgMembers(response) {
  const status = await bridgeStatus();
  if (!status.compatible) return json(response, 503, { error: status.reason, status });
  const bridge = process.env.SPG_BRIDGE_URL.replace(/\/$/, '');
  const result = await fetch(`${bridge}/api/members`, { headers: { Authorization: `Bearer ${process.env.SPG_BRIDGE_TOKEN}` }, signal: AbortSignal.timeout(120000) });
  if (!result.ok) return json(response, 502, { error: `Die SPG-Brücke antwortet mit HTTP ${result.status}.` });
  const payload = await result.json();
  if (!Array.isArray(payload.members)) return json(response, 502, { error: 'Die SPG-Brücke hat keinen gültigen Mitgliederbestand geliefert.' });
  return json(response, 200, store.importSpg(payload.members, 'app'));
}

async function exportSpgBackup(response) {
  const status = await bridgeStatus();
  if (!status.compatible) return json(response, 503, { error: status.reason, status });
  const pendingMembers = store.listMembers().filter((member) => !member.spgSyncedAt);
  if (pendingMembers.length > 0 && !status.writeCompatible) {
    return json(response, 409, {
      error: `Die Sicherung ist gesperrt: ${pendingMembers.length} Webapp-Datensätze warten auf den vollständigen SPG-Roundtrip und die Schreibfreigabe.`,
    });
  }
  const bridge = process.env.SPG_BRIDGE_URL.replace(/\/$/, '');
  if (pendingMembers.length > 0) {
    const syncResult = await fetch(`${bridge}/api/members/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SPG_BRIDGE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ members: pendingMembers }),
      signal: AbortSignal.timeout(120000),
    });
    const syncBody = await syncResult.json();
    if (!syncResult.ok || !syncBody.ok || !Array.isArray(syncBody.mappings)) {
      return json(response, 502, { error: syncBody.error || 'Die SPG-Brücke konnte die Änderungen nicht speichern.' });
    }
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const mark = db.prepare('UPDATE members SET member_number=?, spg_synced_at=?, updated_at=? WHERE member_number=? AND spg_synced_at IS NULL');
      for (const mapping of syncBody.mappings) mark.run(mapping.memberNumber, now, now, mapping.localMemberNumber);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const result = await fetch(`${bridge}/api/backups`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.SPG_BRIDGE_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ mandant: 'GUT', expectedSqlServerMajor: status.expectedSqlServerMajor, expectedDatabaseVersion: status.expectedDatabaseVersion }) });
  if (!result.ok) return json(response, 502, { error: 'Die SPG-Brücke konnte keine geprüfte Sicherung erstellen.' });
  response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': result.headers.get('content-disposition') || `attachment; filename="GUT_${timestampCompact()}.zip"` });
  const buffer = Buffer.from(await result.arrayBuffer());
  response.end(buffer);
}

function createSepaXml({ members, settings, collectionDate, format }) {
  if (!members.length) throw new Error('Keine beitragsbereiten SEPA-Mitglieder gefunden.');
  if (!validIban(settings.iban)) throw new Error('Die Vereins-IBAN ist ungültig.');
  if (!settings.creditorId || !settings.bic) throw new Error('Gläubiger-ID oder Vereins-BIC fehlt.');
  const invalid = members.find((m) => !validIban(m.iban) || !m.mandateReference || !m.mandateSignedAt);
  if (invalid) throw new Error(`SEPA-Angaben bei ${invalid.memberNumber} sind unvollständig oder ungültig.`);
  const now = new Date();
  const messageId = `${safe(settings.prefix)}-${timestampCompact(now)}`.slice(0, 35);
  const total = members.reduce((sum, m) => sum + m.annualFeeCents, 0);
  const bicTag = format.endsWith('.08') ? 'BICFI' : 'BIC';
  const transactions = members.map((m, index) => `<DrctDbtTxInf><PmtId><EndToEndId>${xml(`${m.memberNumber}-${collectionDate.replaceAll('-', '')}-${index + 1}`.slice(0, 35))}</EndToEndId></PmtId><InstdAmt Ccy="EUR">${money(m.annualFeeCents)}</InstdAmt><DrctDbtTx><MndtRltdInf><MndtId>${xml(m.mandateReference)}</MndtId><DtOfSgntr>${xml(m.mandateSignedAt)}</DtOfSgntr></MndtRltdInf></DrctDbtTx><DbtrAgt><FinInstnId>${m.bic ? `<${bicTag}>${xml(m.bic)}</${bicTag}>` : '<Othr><Id>NOTPROVIDED</Id></Othr>'}</FinInstnId></DbtrAgt><Dbtr><Nm>${xml(m.accountHolder || `${m.firstName} ${m.lastName}`)}</Nm></Dbtr><DbtrAcct><Id><IBAN>${xml(iban(m.iban))}</IBAN></Id></DbtrAcct><RmtInf><Ustrd>${xml(`Mitgliedsbeitrag ${m.memberNumber}`)}</Ustrd></RmtInf></DrctDbtTxInf>`).join('');
  const content = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:${format}"><CstmrDrctDbtInitn><GrpHdr><MsgId>${xml(messageId)}</MsgId><CreDtTm>${now.toISOString()}</CreDtTm><NbOfTxs>${members.length}</NbOfTxs><CtrlSum>${money(total)}</CtrlSum><InitgPty><Nm>${xml(settings.clubName)}</Nm></InitgPty></GrpHdr><PmtInf><PmtInfId>${xml(messageId)}</PmtInfId><PmtMtd>DD</PmtMtd><BtchBookg>true</BtchBookg><NbOfTxs>${members.length}</NbOfTxs><CtrlSum>${money(total)}</CtrlSum><PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>RCUR</SeqTp></PmtTpInf><ReqdColltnDt>${collectionDate}</ReqdColltnDt><Cdtr><Nm>${xml(settings.clubName)}</Nm></Cdtr><CdtrAcct><Id><IBAN>${xml(iban(settings.iban))}</IBAN></Id></CdtrAcct><CdtrAgt><FinInstnId><${bicTag}>${xml(settings.bic)}</${bicTag}></FinInstnId></CdtrAgt><ChrgBr>SLEV</ChrgBr><CdtrSchmeId><Id><PrvtId><Othr><Id>${xml(settings.creditorId)}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>${transactions}</PmtInf></CstmrDrctDbtInitn></Document>`;
  return { xml: content, messageId };
}

function xml(value) { return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;'); }
function money(cents) { return (cents / 100).toFixed(2); }
function safe(value) { return String(value || 'GUT-WEB').replace(/[^A-Za-z0-9+?/:().,'-]/g, '-').slice(0, 20); }
function timestampCompact(dateValue = new Date()) { return dateValue.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14); }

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
