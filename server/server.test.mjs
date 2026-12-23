import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { toolNames } from './mcp.mjs';

const token = 'test-token-'.padEnd(40, 'x');
const base = 'http://127.0.0.1:3999';
const basic = { Authorization: `Basic ${Buffer.from('admin:geheim').toString('base64')}` };
const dataDir = mkdtempSync(join(tmpdir(), 'verein-'));
const env = { ...process.env, PORT: '3999', DATA_DIR: dataDir, ADMIN_USER: 'admin', ADMIN_PASSWORD: 'geheim', AGENT_TOKEN: token };
let child;

before(async () => {
  // Datenbank im Zustand vor den Migrationen, mit abweichendem Einzelbeitrag und Altfehlern.
  const old = new DatabaseSync(join(dataDir, 'verein.sqlite'));
  old.exec(`CREATE TABLE members (id TEXT PRIMARY KEY, member_number TEXT NOT NULL UNIQUE, salutation TEXT, title TEXT, first_name TEXT NOT NULL, last_name TEXT NOT NULL, gender TEXT, birth_date TEXT, street TEXT, postal_code TEXT, city TEXT, country TEXT NOT NULL DEFAULT 'DE', phone_private TEXT, phone_mobile TEXT, phone_business TEXT, email TEXT, website TEXT, entry_date TEXT NOT NULL, exit_date TEXT, exit_reason TEXT, department TEXT NOT NULL DEFAULT 'Fussball', department_entry_date TEXT, contribution_type TEXT NOT NULL, annual_fee_cents INTEGER NOT NULL DEFAULT 0, payment_frequency TEXT NOT NULL DEFAULT 'j', payment_method TEXT NOT NULL DEFAULT 's', account_holder TEXT, iban TEXT, bic TEXT, mandate_reference TEXT, mandate_signed_at TEXT, sepa_sequence TEXT NOT NULL DEFAULT 'RCUR', function_name TEXT, honors TEXT, alternate_address TEXT, custom_fields TEXT NOT NULL DEFAULT '{}', notes TEXT, privacy_consent_at TEXT, image_consent INTEGER NOT NULL DEFAULT 0, email_consent INTEGER NOT NULL DEFAULT 0, spg_synced_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  const insert = old.prepare(`INSERT INTO members (id, member_number, first_name, last_name, entry_date, exit_date, contribution_type, annual_fee_cents, iban, birth_date, spg_synced_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', 'x', 'x')`);
  insert.run('spg:0001', '0001', 'Alt', 'Beispiel', '', null, 'Erwachsene aktive Mitglieder', 8000, 'KAPUTT', '1980-01-01');
  insert.run('spg:0002', '0002', 'Sonder', 'Beitrag', '2020-01-01', null, 'Erwachsene aktive Mitglieder', 5000, null, null);
  insert.run('spg:0003', '0003', 'Ex', 'Mitglied', '2020-01-01', '2021-01-01', 'Erwachsene aktive Mitglieder', 8000, null, null);
  insert.run('spg:0004', '0004', 'Zu', 'Alt', '2020-01-01', null, 'Jugendliche bis 17 Jahren', 6000, null, '1990-01-01');
  old.close();
  child = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], { env, stdio: 'inherit' });
  for (let i = 0; i < 50; i += 1) { try { await fetch(`${base}/api/health`); return; } catch { await new Promise((done) => setTimeout(done, 100)); } }
  throw new Error('Server startet nicht');
});
after(() => { child.kill(); rmSync(dataDir, { recursive: true, force: true }); });

async function api(method, path, body, headers = {}) {
  const response = await fetch(base + path, { method, headers: { ...basic, 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
async function rpc(method, params, headers = {}) {
  const response = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
}
async function call(name, args = {}) {
  const { body } = await rpc('tools/call', { name, arguments: args });
  assert.ok(body.result, JSON.stringify(body));
  const value = body.result.content[0].text;
  if (body.result.isError) throw new Error(value);
  return JSON.parse(value);
}

test('Zugriff: App-Passwort und Agenten-Token sind getrennt', async () => {
  assert.equal((await fetch(`${base}/api/members`)).status, 401);
  assert.equal((await fetch(`${base}/api/members`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);
  assert.equal((await rpc('ping', {}, { Authorization: basic.Authorization })).status, 401);
  assert.equal((await rpc('ping', {}, { Origin: 'http://boese.example' })).status, 403);
  assert.equal((await rpc('ping')).status, 200);
  assert.equal((await api('POST', '/api/members', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${token}` } })).status, 405);
});

test('MCP: Handshake, Werkzeugliste, Eingabeprüfung', async () => {
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).body.result.protocolVersion, '2025-06-18');
  const notification = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(notification.status, 202);
  const { tools } = (await rpc('tools/list')).body.result;
  assert.deepEqual(tools.map((tool) => tool.name), toolNames);
  assert.ok(tools.every((tool) => tool.inputSchema.type === 'object' && tool.annotations && !('run' in tool)));
  await assert.rejects(call('update_member', { member: '0002', changes: { memberNumber: '9' } }), /Unbekanntes Feld/);
  await assert.rejects(call('get_member', {}), /member fehlt/);
  assert.equal((await rpc('tools/call', { name: 'gibt_es_nicht' })).body.error.code, -32602);
});

test('Anlegen, Teiländerung, Protokoll und Rückgängig', async () => {
  const { member, changeId } = await call('create_member', { firstName: 'Nora', lastName: 'Neu', entryDate: '2026-01-01', contributionType: 'Inaktive/fördernde Mitglieder' });
  assert.equal(member.memberNumber, '0005'); assert.equal(member.annualFeeCents, 1500); assert.equal(member.country, 'DE');
  const edit = await call('update_member', { member: '0005', changes: { city: 'Güttingen', customFields: { a: 1 } } });
  assert.equal(edit.member.city, 'Güttingen'); assert.equal(edit.member.lastName, 'Neu'); assert.deepEqual(edit.member.customFields, { a: 1 });
  assert.equal((await call('update_member', { member: '0005', changes: { city: 'Güttingen' } })).changeId, null);
  await assert.rejects(call('undo_change', { changeId }), /Konflikt/);
  assert.deepEqual((await call('get_change', { changeId: edit.changeId })).records[0].fields.city, { before: null, after: 'Güttingen' });
  const undone = await call('undo_change', { changeId: edit.changeId });
  assert.equal((await call('get_member', { member: '0005' })).member.city, null);
  await assert.rejects(call('undo_change', { changeId: edit.changeId }), /bereits/);
  await call('undo_change', { changeId: undone.changeId });
  assert.equal((await call('get_member', { member: '0005' })).member.city, 'Güttingen');
  assert.equal((await call('list_changes', { member: '0005' })).changes.length, 4);
});

test('Prüfungen: nur geänderte Felder, Altfehler blockieren nicht', async () => {
  assert.equal((await call('update_member', { member: '0001', changes: { iban: 'KAPUTT', entryDate: '', notes: 'ok' } })).member.notes, 'ok');
  await assert.rejects(call('update_member', { member: '0002', changes: { iban: 'DE00123' } }), /IBAN/);
  await assert.rejects(call('update_member', { member: '0002', changes: { birthDate: '2026-02-30' } }), /Datum/);
  await assert.rejects(call('update_member', { member: '0002', changes: { contributionType: 'Quatsch' } }), /gibt es nicht/);
  await assert.rejects(call('update_member', { member: '0002', changes: { lastName: null } }), /erforderlich/);
  await assert.rejects(call('end_membership', { member: '0002', exitDate: '2019-01-01' }), /vor dem Eintritt/);
  await assert.rejects(call('update_members', { members: ['0002', '9999'], changes: { city: 'X' } }), /nicht gefunden/);
  assert.equal((await call('get_member', { member: '0002' })).member.city, null);
});

test('App: veraltetes Formular überschreibt keine Agentenänderung', async () => {
  const { member } = await call('get_member', { member: '0002' });
  await call('update_member', { member: '0002', changes: { phoneMobile: '0170' } });
  const { id: _id, age: _age, issues: _issues, ...form } = member;
  const stale = await api('PUT', `/api/members/${member.id}`, { ...form, expectedUpdatedAt: member.updatedAt });
  assert.equal(stale.status, 409);
  const fresh = (await call('get_member', { member: '0002' })).member;
  const saved = await api('PUT', `/api/members/${member.id}`, { ...form, phoneMobile: '0171', expectedUpdatedAt: fresh.updatedAt });
  assert.equal(saved.status, 200); assert.equal(saved.body.member.phoneMobile, '0171');
  assert.equal((await call('list_changes', { limit: 1 })).changes[0].actor, 'app');
});

test('Beitragsart: Satz ändern, Einzelbeiträge und Ausgetretene bleiben', async () => {
  const preview = await call('save_contribution_type', { code: '01', annualFeeCents: 9000, applyToMembers: true, preview: true });
  assert.deepEqual([preview.membersAffected, preview.membersWithDifferentFee, preview.annualDifferenceCents], [1, 1, 1000]);
  assert.equal((await call('get_member', { member: '0001' })).member.annualFeeCents, 8000);
  const { changeId } = await call('save_contribution_type', { code: '01', name: 'Aktive', annualFeeCents: 9000, applyToMembers: true });
  const fees = async () => Promise.all(['0001', '0002', '0003'].map(async (number) => { const { member } = await call('get_member', { member: number }); return [member.contributionType, member.annualFeeCents]; }));
  assert.deepEqual(await fees(), [['Aktive', 9000], ['Aktive', 5000], ['Aktive', 8000]]);
  await call('undo_change', { changeId });
  assert.deepEqual((await fees()).map(([name, fee]) => `${name}:${fee}`), ['Erwachsene aktive Mitglieder:8000', 'Erwachsene aktive Mitglieder:5000', 'Erwachsene aktive Mitglieder:8000']);
  await assert.rejects(call('delete_contribution_type', { code: '01' }), /noch 3/);
  const created = await call('save_contribution_type', { name: 'Passiv', annualFeeCents: 500 });
  assert.equal(created.contributionType.code, '05');
  await assert.rejects(call('save_contribution_type', { name: 'Passiv', annualFeeCents: 1 }), /vergeben/);
  await call('delete_contribution_type', { code: '05' });
});

test('Übersicht und Suche', async () => {
  const overview = await call('get_overview');
  assert.equal(overview.exitedMembers, 1); assert.equal(overview.issuesAmongActive.age_mismatch, 1);
  assert.deepEqual(overview.missingClubSettings, ['creditorId', 'iban', 'bic']);
  const found = await call('search_members', { issue: 'age_mismatch' });
  assert.equal(found.members[0].memberNumber, '0004'); assert.ok(!('iban' in found.members[0]));
  assert.equal((await call('search_members', { search: 'beispiel alt' })).total, 1);
  assert.equal((await call('preview_sepa')).ready, false);
});

test('Austritt, Wiedereintritt, Löschen und endgültiges Löschen', async () => {
  await call('end_membership', { member: '0004', exitDate: '2026-01-31', reason: 'Umzug' });
  assert.equal((await call('search_members', { status: 'exited' })).total, 2);
  assert.equal((await call('resume_membership', { member: '0004' })).member.exitDate, null);
  await assert.rejects(call('purge_member', { member: '0004' }), /bereits gelöschten/);
  await call('delete_member', { member: '0004' });
  assert.ok(!(await api('GET', '/api/members')).body.members.some((member) => member.memberNumber === '0004'));
  await assert.rejects(call('update_member', { member: '0004', changes: { city: 'X' } }), /gelöscht/);
  await call('restore_member', { member: '0004' });
  await call('delete_member', { member: '0004' });
  const preview = await call('purge_member', { member: '0004' });
  assert.equal(preview.purged, false);
  assert.equal((await call('purge_member', { member: '0004', confirmation: 'falsch' })).purged, false);
  assert.equal((await call('purge_member', { member: '0004', confirmation: preview.confirmation })).purged, true);
  await assert.rejects(call('get_member', { member: '0004' }), /nicht gefunden/);
  const log = await call('list_changes', { limit: 200 });
  assert.ok(!log.changes.some((entry) => entry.summary.includes('Zu Alt')));
});

test('SEPA-Datei und Einstellungen', async () => {
  await call('update_club_settings', { creditorId: 'DE98ZZZ09999999999', iban: 'DE89 3704 0044 0532 0130 00', bic: 'cobadeffxxx' });
  for (const number of ['0001', '0002', '0005']) await call('update_member', { member: number, changes: { iban: 'DE89370400440532013000', mandateReference: `M${number}`, mandateSignedAt: '2020-01-01' } });
  assert.deepEqual([(await call('preview_sepa')).ready, (await call('preview_sepa')).totalCents], [true, 14500]);
  const response = await fetch(`${base}/api/export/sepa`, { method: 'POST', headers: basic, body: JSON.stringify({ collectionDate: '2027-01-15' }) });
  const xml = await response.text();
  assert.equal(response.status, 200, xml); assert.match(xml, /<CtrlSum>145\.00<\/CtrlSum>/); assert.match(xml, /COBADEFFXXX/);
});

test('Sicherung ist vollständig und lesbar', () => {
  const run = spawnSync(process.execPath, ['--no-warnings', 'server/backup.mjs'], { env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const [file] = readdirSync(join(dataDir, 'backups'));
  const copy = new DatabaseSync(join(dataDir, 'backups', file), { readOnly: true });
  assert.equal(copy.prepare('SELECT count(*) AS n FROM members').get().n, 4); copy.close();
});
