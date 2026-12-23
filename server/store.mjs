// Gesamte Fachlogik. Die Weboberfläche und die Agenten benutzen dieselben Funktionen,
// jede Änderung läuft durch change() und landet damit im Protokoll.
import { createHash } from 'node:crypto';
import { anniversaries, checkText, defaultMilestones, honorText, letterPage, renderLetter, statistics } from './reports.mjs';
import { createSepaXml } from './sepa.mjs';
import { AppError, ageOn, date, iban, integer, safeJson, text, today, validIban } from './values.mjs';

// API-Name, Spalte, Höchstlänge
export const memberFields = [
  ['salutation', 'salutation', 15], ['title', 'title', 20],
  ['firstName', 'first_name', 35], ['lastName', 'last_name', 35],
  ['gender', 'gender', 1], ['birthDate', 'birth_date', 10],
  ['street', 'street', 70], ['postalCode', 'postal_code', 10],
  ['city', 'city', 50], ['country', 'country', 5],
  ['phonePrivate', 'phone_private', 30], ['phoneMobile', 'phone_mobile', 30],
  ['phoneBusiness', 'phone_business', 30], ['email', 'email', 100],
  ['website', 'website', 150], ['entryDate', 'entry_date', 10],
  ['exitDate', 'exit_date', 10], ['exitReason', 'exit_reason', 100],
  ['department', 'department', 50], ['departmentEntryDate', 'department_entry_date', 10],
  ['contributionType', 'contribution_type', 70], ['paymentFrequency', 'payment_frequency', 1],
  ['paymentMethod', 'payment_method', 1], ['accountHolder', 'account_holder', 70],
  ['iban', 'iban', 34], ['bic', 'bic', 11],
  ['mandateReference', 'mandate_reference', 35], ['mandateSignedAt', 'mandate_signed_at', 10],
  ['sepaSequence', 'sepa_sequence', 4], ['functionName', 'function_name', 100],
  ['honors', 'honors', 2000], ['alternateAddress', 'alternate_address', 2000],
  ['customFields', 'custom_fields', 8000], ['notes', 'notes', 8000],
  ['privacyConsentAt', 'privacy_consent_at', 10],
];
const flags = [['imageConsent', 'image_consent'], ['emailConsent', 'email_consent']];
const dateFields = new Set(['birthDate', 'entryDate', 'exitDate', 'departmentEntryDate', 'mandateSignedAt', 'privacyConsentAt']);
const choices = { paymentMethod: ['s', 'r', 'b', 'l'], sepaSequence: ['FRST', 'RCUR', 'OOFF', 'FNAL'], paymentFrequency: ['m', 'v', 'h', 'j', 's'] };
// NOT-NULL-Spalten: leer statt NULL
const emptyDefaults = { first_name: '', last_name: '', entry_date: '', country: '', department: '', contribution_type: '', payment_frequency: '', payment_method: '', sepa_sequence: '', custom_fields: '{}' };
const createDefaults = { country: 'DE', department: 'Fussball', paymentFrequency: 'j', paymentMethod: 's', sepaSequence: 'RCUR' };
// Nur für lesbare Protokolltexte
const labels = {
  salutation: 'Anrede', title: 'Titel', firstName: 'Vorname', lastName: 'Nachname', gender: 'Geschlecht', birthDate: 'Geburtsdatum', street: 'Straße', postalCode: 'PLZ', city: 'Ort', country: 'Land',
  phonePrivate: 'Telefon privat', phoneMobile: 'Mobil', phoneBusiness: 'Telefon dienstlich', email: 'E-Mail', website: 'Homepage', entryDate: 'Eintritt', exitDate: 'Austritt', exitReason: 'Austrittsgrund',
  department: 'Abteilung', departmentEntryDate: 'Abteilungseintritt', contributionType: 'Beitragsart', paymentFrequency: 'Zahlweise', paymentMethod: 'Zahlart', accountHolder: 'Kontoinhaber', iban: 'IBAN', bic: 'BIC',
  mandateReference: 'Mandatsreferenz', mandateSignedAt: 'Mandatsdatum', sepaSequence: 'SEPA-Sequenz', functionName: 'Funktion', honors: 'Ehrungen', alternateAddress: 'Postanschrift', customFields: 'Zusatzfelder', notes: 'Notizen',
  privacyConsentAt: 'DSGVO-Zustimmung', imageConsent: 'Bildfreigabe', emailConsent: 'E-Mail-Freigabe', annualFeeCents: 'Jahresbeitrag', clubName: 'Vereinsname', creditorId: 'Gläubiger-ID', sepaMessagePrefix: 'Nachrichtenkürzel', senderAddress: 'Absenderadresse', letterSignature: 'Grußformel',
};
const settingFields = [['clubName', 'club_name', 70], ['creditorId', 'creditor_id', 35], ['iban', 'iban', 34], ['bic', 'bic', 11], ['sepaMessagePrefix', 'sepa_message_prefix', 20], ['senderAddress', 'sender_address', 120], ['letterSignature', 'letter_signature', 400]];
const entities = { member: ['members', 'id'], contribution_type: ['contribution_types', 'code'], settings: ['club_settings', 'id'], run: ['contribution_runs', 'id'], run_item: ['run_items', 'id'], letter_template: ['letter_templates', 'id'], letter: ['letters', 'id'] };
const paymentLabels = { open: 'offen', paid: 'bezahlt', returned: 'Rücklastschrift', waived: 'erlassen' };
export const paymentStates = Object.keys(paymentLabels);
export const issueNames = ['no_email', 'no_birth_date', 'no_entry_date', 'no_address', 'no_house_number', 'no_contribution_type', 'sepa_incomplete', 'age_mismatch', 'fee_differs'];

export function toMember(row) {
  const member = { id: row.id, memberNumber: row.member_number };
  for (const [api, column] of memberFields) member[api] = row[column];
  return Object.assign(member, {
    customFields: safeJson(row.custom_fields), annualFeeCents: row.annual_fee_cents,
    imageConsent: Boolean(row.image_consent), emailConsent: Boolean(row.email_consent),
    spgSyncedAt: row.spg_synced_at, archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at,
  });
}
const toType = (row) => ({ code: row.code, name: row.name, annualFeeCents: row.annual_fee_cents, minAge: row.min_age, maxAge: row.max_age });
const same = (a, b) => (a ?? null) === (b ?? null);
const euro = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
const isActive = (row, day = today()) => !row.archived_at && (!row.exit_date || row.exit_date > day);
const label = (row) => `${row.first_name} ${row.last_name} (${row.member_number})`;

export function createStore(db) {
  const rowOf = (entity, id) => { const [table, key] = entities[entity]; return db.prepare(`SELECT * FROM ${table} WHERE ${key} = ?`).get(id); };
  const allMembers = () => db.prepare('SELECT * FROM members ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE').all();
  const typeByName = (name) => db.prepare('SELECT * FROM contribution_types WHERE name = ?').get(name);

  function findMember(reference) {
    const row = rowOf('member', reference) || db.prepare('SELECT * FROM members WHERE member_number = ?').get(reference);
    if (!row) throw new AppError('Mitglied nicht gefunden.', 404);
    return row;
  }

  // Ein Aufruf = ein Protokolleintrag. Ohne tatsächliche Änderung entsteht keiner.
  function change(actor, action, work, undoes = null) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const rows = [];
      const write = (entity, id, values) => {
        const [table, key] = entities[entity];
        const before = rowOf(entity, id);
        if (values === null) db.prepare(`DELETE FROM ${table} WHERE ${key} = ?`).run(id);
        else if (before) {
          const changed = Object.entries(values).filter(([column, value]) => !same(before[column], value));
          if (!changed.length) return before;
          if ('updated_at' in before && !('updated_at' in values)) changed.push(['updated_at', stamp(before.updated_at)]);
          db.prepare(`UPDATE ${table} SET ${changed.map(([column]) => `${column} = ?`).join(', ')} WHERE ${key} = ?`).run(...changed.map(([, value]) => value), id);
        } else {
          const columns = Object.keys(values);
          db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(values));
        }
        const after = rowOf(entity, id);
        rows.push({ entity, id, before, after });
        return after;
      };
      const { result, summary } = work(write);
      let changeId = null;
      if (rows.length) {
        changeId = Number(db.prepare('INSERT INTO changes (at, actor, action, summary, undoes) VALUES (?, ?, ?, ?, ?)').run(new Date().toISOString(), actor, action, summary, undoes).lastInsertRowid);
        const insert = db.prepare('INSERT INTO change_rows (change_id, entity, entity_id, before, after) VALUES (?, ?, ?, ?, ?)');
        for (const row of rows) insert.run(changeId, row.entity, String(row.id), row.before ? JSON.stringify(row.before) : null, row.after ? JSON.stringify(row.after) : null);
        if (undoes) db.prepare('UPDATE changes SET undone_by = ? WHERE id = ?').run(changeId, undoes);
      }
      db.exec('COMMIT');
      return { ...result, changeId };
    } catch (error) {
      db.exec('ROLLBACK');
      if (String(error).includes('UNIQUE')) throw new AppError('Name oder Nummer ist bereits vergeben.', 409);
      throw error;
    }
  }
  // updated_at muss sich immer ändern, auch bei zwei Änderungen in derselben Millisekunde.
  function stamp(previous) {
    const last = Date.parse(previous) || 0;
    return new Date(Math.max(Date.now(), last + 1)).toISOString();
  }

  // Prüft nur Felder, die sich ändern. Unvollständige Altdaten blockieren so keine andere Korrektur.
  function memberChanges(input, before = {}) {
    const values = {};
    for (const [api, column, max] of memberFields) {
      if (!(api in input)) continue;
      let value;
      if (api === 'customFields') {
        const parsed = typeof input[api] === 'string' ? parseObject(input[api]) : input[api] ?? {};
        if (typeof parsed !== 'object' || Array.isArray(parsed)) throw new AppError('Zusatzfelder müssen ein JSON-Objekt sein.');
        if (before.custom_fields && JSON.stringify(safeJson(before.custom_fields)) === JSON.stringify(parsed)) continue;
        value = JSON.stringify(parsed);
      } else value = text(input[api], Infinity);
      if (api === 'iban') value = iban(value) || null;
      if (api === 'bic' && value) value = value.toUpperCase();
      value = value ?? emptyDefaults[column] ?? null;
      if (same(before[column], value) || (!before[column] && !value)) continue;
      if (value && value.length > max) throw new AppError(`${api} ist zu lang (höchstens ${max} Zeichen).`);
      if (value && dateFields.has(api) && !date(value)) throw new AppError(`${api} ist kein gültiges Datum (JJJJ-MM-TT).`);
      if (['firstName', 'lastName', 'entryDate'].includes(api) && !value) throw new AppError('Vorname, Nachname und Eintrittsdatum sind erforderlich.');
      if (value && choices[api] && !choices[api].includes(value)) throw new AppError(`${api} muss einer dieser Werte sein: ${choices[api].join(', ')}.`);
      if (value && api === 'iban' && !validIban(value)) throw new AppError('Die IBAN ist ungültig.');
      if (value && api === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new AppError('Die E-Mail-Adresse ist ungültig.');
      if (value && api === 'contributionType' && !typeByName(value)) throw new AppError(`Die Beitragsart „${value}“ gibt es nicht.`);
      values[column] = value;
    }
    for (const [api, column] of flags) if (api in input) values[column] = input[api] ? 1 : 0;
    if ('annualFeeCents' in input) {
      values.annual_fee_cents = integer(input.annualFeeCents, 0, 10_000_000);
      if (values.annual_fee_cents === null) throw new AppError('Der Beitrag ist ungültig.');
    }
    const entry = values.entry_date ?? before.entry_date;
    const exit = 'exit_date' in values ? values.exit_date : before.exit_date;
    if (('entry_date' in values || 'exit_date' in values) && entry && exit && exit < entry) throw new AppError('Der Austritt liegt vor dem Eintritt.');
    return values;
  }
  function parseObject(value) { if (!value.trim()) return {}; try { return JSON.parse(value) ?? {}; } catch { throw new AppError('Zusatzfelder müssen ein JSON-Objekt sein.'); } }

  function nextMemberNumber() {
    let highest = 0n; let width = 1;
    for (const { member_number: number } of db.prepare('SELECT member_number FROM members').all()) {
      if (!/^\d+$/.test(number)) continue;
      const value = BigInt(number);
      if (value > highest) { highest = value; width = number.length; } else if (value === highest) width = Math.max(width, number.length);
    }
    return String(highest + 1n).padStart(width, '0');
  }

  function createMember(input, actor) {
    return change(actor, 'member.create', (write) => {
      const complete = { ...createDefaults, ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null && value !== undefined && value !== '')) };
      for (const field of ['firstName', 'lastName', 'entryDate']) if (!text(complete[field], 100)) throw new AppError('Vorname, Nachname und Eintrittsdatum sind erforderlich.');
      complete.departmentEntryDate ??= complete.entryDate;
      if (!complete.contributionType) throw new AppError('Die Beitragsart fehlt.');
      const type = typeByName(text(complete.contributionType, 70));
      if (!type) throw new AppError(`Die Beitragsart „${complete.contributionType}“ gibt es nicht.`);
      complete.annualFeeCents ??= type.annual_fee_cents;
      const now = new Date().toISOString();
      const id = crypto.randomUUID(); const memberNumber = nextMemberNumber();
      complete.mandateReference ??= defaultReference(memberNumber);
      const row = write('member', id, { id, ...emptyDefaults, ...memberChanges(complete), member_number: memberNumber, created_at: now, updated_at: now });
      return { result: { member: toMember(row) }, summary: `${label(row)} angelegt` };
    });
  }

  function updateMembers(references, patch, actor, { expectedUpdatedAt, action = 'member.update', verb = 'geändert' } = {}) {
    const rows = references.map(findMember);
    return change(actor, action, (write) => {
      const members = [];
      const touched = new Set();
      for (const before of rows) {
        if (before.archived_at) throw new AppError(`${label(before)} ist gelöscht. Zuerst wiederherstellen.`, 409);
        if (expectedUpdatedAt && before.updated_at !== expectedUpdatedAt) throw new AppError('Das Mitglied wurde inzwischen geändert. Bitte neu laden und erneut bearbeiten.', 409);
        const values = memberChanges(patch, before);
        // Bestehende Referenzen bleiben: Sie gehören zum unterschriebenen Mandat. Nur leere werden ergänzt.
        if (['payment_method', 'iban', 'mandate_reference', 'mandate_signed_at'].some((column) => column in values) && !('mandate_reference' in values ? values.mandate_reference : before.mandate_reference)) values.mandate_reference = defaultReference(before.member_number);
        const changed = Object.keys(values).filter((column) => !same(before[column], values[column]));
        if (changed.includes('mandate_reference')) values.previous_mandate_reference = changed.includes('mandate_signed_at') ? null : previousReference(before);
        if (changed.length) { values.spg_synced_at = null; changed.forEach((column) => touched.add(column)); }
        members.push(toMember(write('member', before.id, values)));
      }
      const who = rows.length === 1 ? label(rows[0]) : `${rows.length} Mitglieder`;
      const names = [...memberFields, ...flags, ['annualFeeCents', 'annual_fee_cents']].filter(([, column]) => touched.has(column)).map(([api]) => labels[api]);
      return { result: { members }, summary: `${who} ${verb}: ${names.join(', ')}` };
    });
  }

  function setArchived(reference, archived, actor) {
    const before = findMember(reference);
    return change(actor, archived ? 'member.delete' : 'member.restore', (write) => {
      const row = write('member', before.id, { archived_at: archived ? before.archived_at || new Date().toISOString() : null });
      return { result: { member: toMember(row) }, summary: `${label(row)} ${archived ? 'gelöscht (wiederherstellbar)' : 'wiederhergestellt'}` };
    });
  }

  // Endgültig: entfernt auch die Protokollinhalte zu dieser Person.
  function purgeMember(reference, confirmation, actor) {
    const row = findMember(reference);
    if (!row.archived_at) throw new AppError('Endgültig löschen geht nur bei bereits gelöschten Mitgliedern. Zuerst delete_member ausführen.', 409);
    const expected = createHash('sha256').update(`purge:${row.id}:${row.updated_at}`).digest('hex').slice(0, 10);
    if (confirmation !== expected) return { purged: false, member: { memberNumber: row.member_number, firstName: row.first_name, lastName: row.last_name }, confirmation: expected, warning: 'Nicht umkehrbar. Stammdaten und Protokollinhalte werden entfernt, ältere Sicherungen bleiben. Aufbewahrungspflichten für Beitragsbelege prüfen. Zum Löschen erneut mit confirmation aufrufen.' };
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`UPDATE changes SET summary = 'Eintrag zu endgültig gelöschtem Mitglied' WHERE id IN (SELECT change_id FROM change_rows WHERE entity = 'member' AND entity_id = ?) AND 1 = (SELECT count(DISTINCT entity_id) FROM change_rows WHERE change_id = changes.id)`).run(row.id);
      db.prepare("DELETE FROM change_rows WHERE entity = 'member' AND entity_id = ?").run(row.id);
      // Beträge und Buchungsjahre bleiben als Beleg, alles Persönliche geht.
      for (const { id } of db.prepare('SELECT id FROM run_items WHERE member_id = ?').all(row.id)) {
        db.prepare("UPDATE changes SET summary = 'Eintrag zu endgültig gelöschtem Mitglied' WHERE action = 'run.payment' AND id IN (SELECT change_id FROM change_rows WHERE entity = 'run_item' AND entity_id = ?) AND 1 = (SELECT count(*) FROM change_rows WHERE change_id = changes.id)").run(id);
        db.prepare("DELETE FROM change_rows WHERE entity = 'run_item' AND entity_id = ?").run(id);
        db.prepare("UPDATE run_items SET name = 'Gelöschtes Mitglied', note = NULL, account_holder = NULL, iban = NULL, bic = NULL, mandate_reference = NULL, mandate_signed_at = NULL, original_mandate_reference = NULL WHERE id = ?").run(id);
      }
      db.prepare('DELETE FROM members WHERE id = ?').run(row.id);
      db.prepare('INSERT INTO changes (at, actor, action, summary) VALUES (?, ?, ?, ?)').run(new Date().toISOString(), actor, 'member.purge', `Mitglied ${row.member_number} endgültig gelöscht`);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return { purged: true };
  }

  function issuesOf(row, types) {
    const type = types.get(row.contribution_type);
    const age = ageOn(row.birth_date);
    const found = [];
    if (!row.email) found.push('no_email');
    if (!row.birth_date) found.push('no_birth_date');
    if (!row.entry_date) found.push('no_entry_date');
    if (!row.street || !row.postal_code || !row.city) found.push('no_address');
    else if (!/\d/.test(row.street)) found.push('no_house_number');
    if (!type) found.push('no_contribution_type');
    if (row.payment_method === 's' && (!validIban(row.iban) || !row.mandate_reference || !row.mandate_signed_at)) found.push('sepa_incomplete');
    if (type && age !== null && ((type.min_age !== null && age < type.min_age) || (type.max_age !== null && age > type.max_age))) found.push('age_mismatch');
    if (type && row.annual_fee_cents !== type.annual_fee_cents) found.push('fee_differs');
    return found;
  }
  const typeMap = () => new Map(db.prepare('SELECT * FROM contribution_types').all().map((row) => [row.name, row]));

  function searchMembers({ search, status = 'active', contributionType, paymentMethod, issue, limit = 50, offset = 0 } = {}) {
    const types = typeMap(); const words = (search || '').toLocaleLowerCase('de').split(/\s+/).filter(Boolean);
    const matches = allMembers().filter((row) => {
      if (status === 'deleted' ? !row.archived_at : row.archived_at) return false;
      if (status === 'active' && !isActive(row)) return false;
      if (status === 'exited' && isActive(row)) return false;
      if (contributionType && row.contribution_type !== contributionType) return false;
      if (paymentMethod && row.payment_method !== paymentMethod) return false;
      if (issue && !issuesOf(row, types).includes(issue)) return false;
      const haystack = [row.member_number, row.first_name, row.last_name, row.street, row.postal_code, row.city, row.email, row.function_name].join(' ').toLocaleLowerCase('de');
      return words.every((word) => haystack.includes(word));
    });
    return { total: matches.length, limit, offset, members: matches.slice(offset, offset + limit).map((row) => ({
      id: row.id, memberNumber: row.member_number, firstName: row.first_name, lastName: row.last_name, birthDate: row.birth_date, age: ageOn(row.birth_date),
      city: row.city, entryDate: row.entry_date, exitDate: row.exit_date, contributionType: row.contribution_type, annualFeeCents: row.annual_fee_cents,
      paymentMethod: row.payment_method, issues: issuesOf(row, types),
    })) };
  }

  function overview() {
    const rows = allMembers(); const types = typeMap(); const active = rows.filter((row) => isActive(row));
    const issues = Object.fromEntries(issueNames.map((name) => [name, 0]));
    for (const row of active) for (const name of issuesOf(row, types)) issues[name] += 1;
    const settings = getSettings();
    return {
      date: today(), activeMembers: active.length, exitedMembers: rows.filter((row) => !row.archived_at && !isActive(row)).length, deletedMembers: rows.filter((row) => row.archived_at).length,
      annualTargetCents: active.reduce((sum, row) => sum + row.annual_fee_cents, 0), contributionTypes: listTypes(), issuesAmongActive: issues,
      openPayments: openPayments(), lastRun: listRuns().runs[0] ?? null,
      missingClubSettings: ['creditorId', 'iban', 'bic'].filter((key) => !settings[key]),
    };
  }

  function listTypes() {
    const active = allMembers().filter((row) => isActive(row));
    return db.prepare('SELECT * FROM contribution_types ORDER BY code').all().map((row) => {
      const assigned = active.filter((member) => member.contribution_type === row.name);
      return { ...toType(row), activeMembers: assigned.length, membersWithDifferentFee: assigned.filter((member) => member.annual_fee_cents !== row.annual_fee_cents).length, annualTotalCents: assigned.reduce((sum, member) => sum + member.annual_fee_cents, 0) };
    });
  }

  // applyToMembers passt nur aktive Mitglieder an, die bisher genau den alten Satz zahlen.
  function saveType({ code, applyToMembers = false, preview = false, ...input }, actor) {
    const before = code ? rowOf('contribution_type', code) : null;
    if (code && !before) throw new AppError('Beitragsart nicht gefunden.', 404);
    const name = 'name' in input ? text(input.name, 71) : before?.name;
    if (!name || name.length > 70) throw new AppError('Der Name der Beitragsart fehlt oder ist zu lang.');
    const fee = 'annualFeeCents' in input ? integer(input.annualFeeCents, 0, 10_000_000) : before?.annual_fee_cents ?? null;
    if (fee === null) throw new AppError('Der Jahresbeitrag ist ungültig.');
    const ageValue = (key, column) => {
      if (!(key in input)) return before?.[column] ?? null;
      if (input[key] === null || input[key] === '') return null;
      const value = integer(input[key], 0, 120);
      if (value === null) throw new AppError('Die Altersgrenze ist ungültig.');
      return value;
    };
    const minAge = ageValue('minAge', 'min_age'); const maxAge = ageValue('maxAge', 'max_age');
    if (minAge !== null && maxAge !== null && minAge > maxAge) throw new AppError('Das Mindestalter liegt über dem Höchstalter.');
    const assigned = before ? allMembers().filter((row) => row.contribution_type === before.name) : [];
    const feeChanges = before && fee !== before.annual_fee_cents ? assigned.filter((row) => isActive(row) && row.annual_fee_cents === before.annual_fee_cents) : [];
    const impact = {
      membersAffected: applyToMembers ? feeChanges.length : 0, membersOnOldFee: feeChanges.length,
      membersWithDifferentFee: assigned.filter((row) => isActive(row) && row.annual_fee_cents !== before.annual_fee_cents).length,
      annualDifferenceCents: applyToMembers ? feeChanges.length * (fee - before.annual_fee_cents) : 0,
    };
    if (preview) return { preview: true, ...impact };
    return change(actor, before ? 'contribution_type.update' : 'contribution_type.create', (write) => {
      const id = code || String(Math.max(0, ...db.prepare('SELECT code FROM contribution_types').all().map((row) => Number(row.code) || 0)) + 1).padStart(2, '0');
      const values = { name, annual_fee_cents: fee, min_age: minAge, max_age: maxAge };
      const row = write('contribution_type', id, before ? values : { code: id, ...values, updated_at: new Date().toISOString() });
      if (before) {
        const raise = new Set(applyToMembers ? feeChanges.map((member) => member.id) : []);
        for (const member of assigned) {
          const update = {};
          if (name !== before.name) update.contribution_type = name;
          if (raise.has(member.id)) update.annual_fee_cents = fee;
          if (Object.keys(update).length) write('member', member.id, { ...update, spg_synced_at: null });
        }
      }
      const price = before && before.annual_fee_cents !== fee ? ` von ${euro(before.annual_fee_cents)} auf ${euro(fee)}, Mitglieder angepasst: ${impact.membersAffected}` : '';
      return { result: { contributionType: toType(row), ...impact }, summary: `Beitragsart „${name}“ ${before ? 'geändert' : `angelegt (${euro(fee)})`}${price}` };
    });
  }

  function deleteType(code, actor) {
    const row = rowOf('contribution_type', code);
    if (!row) throw new AppError('Beitragsart nicht gefunden.', 404);
    const used = db.prepare('SELECT count(*) AS n FROM members WHERE contribution_type = ?').get(row.name).n;
    if (used) throw new AppError(`Die Beitragsart ist noch ${used} Mitgliedern zugeordnet (auch ausgetretenen).`, 409);
    return change(actor, 'contribution_type.delete', (write) => { write('contribution_type', code, null); return { result: { ok: true }, summary: `Beitragsart „${row.name}“ gelöscht` }; });
  }

  function getSettings() { const row = rowOf('settings', 1); return Object.fromEntries(settingFields.map(([api, column]) => [api, row[column]])); }
  function updateSettings(input, actor) {
    return change(actor, 'settings.update', (write) => {
      const before = rowOf('settings', 1); const values = {};
      for (const [api, column, max] of settingFields) {
        if (!(api in input)) continue;
        let value = text(input[api], Infinity);
        if (value && api === 'iban') value = iban(value);
        if (value && ['bic', 'creditorId'].includes(api)) value = value.replace(/\s+/g, '').toUpperCase();
        if (api === 'sepaMessagePrefix') value ??= 'GUT-WEB';
        if (same(before[column], value) || (!before[column] && !value)) continue;
        if (value && value.length > max) throw new AppError(`${api} ist zu lang.`);
        if (api === 'clubName' && !value) throw new AppError('Der Vereinsname fehlt.');
        if (value && api === 'iban' && !validIban(value)) throw new AppError('Die Vereins-IBAN ist ungültig.');
        values[column] = value;
      }
      write('settings', 1, values);
      return { result: { settings: getSettings() }, summary: `Einstellungen geändert: ${settingFields.filter(([, column]) => column in values).map(([api]) => labels[api]).join(', ')}` };
    });
  }

  function listChanges({ limit = 50, beforeId, memberReference } = {}) {
    const where = []; const params = [];
    if (beforeId) { where.push('c.id < ?'); params.push(beforeId); }
    if (memberReference) { where.push("EXISTS (SELECT 1 FROM change_rows r WHERE r.change_id = c.id AND r.entity = 'member' AND r.entity_id = ?)"); params.push(findMember(memberReference).id); }
    return { changes: db.prepare(`SELECT c.id, c.at, c.actor, c.action, c.summary, c.undoes, c.undone_by AS undoneBy, (SELECT count(*) FROM change_rows r WHERE r.change_id = c.id) AS records FROM changes c ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.id DESC LIMIT ?`).all(...params, limit).map(({ ...row }) => ({ ...row, undoable: row.records > 0 && !row.undoneBy })) };
  }

  function getChange(id) {
    const entry = db.prepare('SELECT id, at, actor, action, summary, undoes, undone_by AS undoneBy FROM changes WHERE id = ?').get(id);
    if (!entry) throw new AppError('Protokolleintrag nicht gefunden.', 404);
    const records = db.prepare('SELECT entity, entity_id AS entityId, before, after FROM change_rows WHERE change_id = ? ORDER BY id').all(id).map((row) => {
      const before = safeJson(row.before); const after = safeJson(row.after);
      const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !same(before[key], after[key]) && !['updated_at', 'spg_synced_at'].includes(key));
      return { entity: row.entity, entityId: row.entityId, fields: Object.fromEntries(fields.map((key) => [key, { before: before[key] ?? null, after: after[key] ?? null }])) };
    });
    return { ...entry, records };
  }

  function undoChange(id, actor) {
    const entry = db.prepare('SELECT * FROM changes WHERE id = ?').get(id);
    if (!entry) throw new AppError('Protokolleintrag nicht gefunden.', 404);
    if (entry.undone_by) throw new AppError('Diese Änderung wurde bereits rückgängig gemacht.', 409);
    const rows = db.prepare('SELECT * FROM change_rows WHERE change_id = ? ORDER BY id DESC').all(id);
    if (!rows.length) throw new AppError('Diese Änderung kann nicht rückgängig gemacht werden.', 409);
    return change(actor, 'undo', (write) => {
      for (const row of rows) {
        const current = rowOf(row.entity, row.entity_id); const after = row.after ? JSON.parse(row.after) : null;
        const unchanged = after ? current && Object.keys(after).every((key) => same(current[key], after[key])) : !current;
        if (!unchanged) throw new AppError('Konflikt: Der Datensatz wurde danach erneut geändert. Zuerst die neuere Änderung rückgängig machen.', 409);
        const before = row.before ? JSON.parse(row.before) : null;
        // updated_at läuft weiter, sonst erkennt ein offenes Formular die Änderung nicht.
        write(row.entity, row.entity_id, before && current ? { ...before, updated_at: stamp(current.updated_at) } : before);
      }
      return { result: { undone: id }, summary: `Rückgängig: ${entry.summary}` };
    }, id);
  }

  // --- Beitragsläufe ---
  const toRun = (row) => {
    const items = db.prepare('SELECT status, payment_method, amount_cents FROM run_items WHERE run_id = ?').all(row.id);
    const total = (match) => { const found = items.filter(match); return { count: found.length, cents: found.reduce((sum, item) => sum + item.amount_cents, 0) }; };
    return {
      id: row.id, year: row.year, collectionDate: row.collection_date, source: row.source, exportedAt: row.exported_at, createdAt: row.created_at,
      total: total(() => true), sepa: total((item) => item.payment_method === 's'), other: total((item) => item.payment_method !== 's'),
      paid: total((item) => item.status === 'paid'), open: total((item) => item.status === 'open'), returned: total((item) => item.status === 'returned'), waived: total((item) => item.status === 'waived'),
      sepaFileAvailable: Boolean(row.message_id),
    };
  };
  const toItem = (row) => ({ memberId: row.member_id, memberNumber: row.member_number, name: row.name, year: row.year, contributionType: row.contribution_type, amountCents: row.amount_cents, paymentMethod: row.payment_method, status: row.status, paidAt: row.paid_at, note: row.note });
  const listRuns = () => ({ runs: db.prepare('SELECT * FROM contribution_runs ORDER BY collection_date DESC, created_at DESC').all().map(toRun) });
  function findRun(id) { const row = rowOf('run', id); if (!row) throw new AppError('Beitragslauf nicht gefunden.', 404); return row; }
  function getRun(id, status) {
    const row = findRun(id);
    const items = db.prepare('SELECT * FROM run_items WHERE run_id = ? ORDER BY name COLLATE NOCASE').all(id).filter((item) => !status || item.status === status);
    return { run: toRun(row), items: items.map(toItem) };
  }
  function openPayments() {
    const { count, cents } = db.prepare("SELECT count(*) AS count, coalesce(sum(amount_cents), 0) AS cents FROM run_items WHERE status IN ('open', 'returned')").get();
    return { count, cents };
  }

  // Ohne confirmation nur Vorschau. Der Code gilt nur für genau den gezeigten Stand.
  function createRun({ year, collectionDate, confirmation }, actor) {
    const day = date(collectionDate);
    if (!day) throw new AppError('Das Einzugsdatum fehlt oder ist ungültig.');
    if (day <= today()) throw new AppError('Das Einzugsdatum muss in der Zukunft liegen.');
    if ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) throw new AppError('Das Einzugsdatum fällt auf ein Wochenende. Bitte einen Bankarbeitstag wählen.');
    const period = integer(year ?? Number(day.slice(0, 4)), 2000, 2100);
    if (period === null || Math.abs(period - Number(day.slice(0, 4))) > 1) throw new AppError('Das Beitragsjahr passt nicht zum Einzugsdatum.');
    const charged = new Set(db.prepare('SELECT member_id FROM run_items WHERE year = ?').all(period).map((item) => item.member_id));
    const active = allMembers().filter((row) => isActive(row, day) && !(row.entry_date > day) && row.annual_fee_cents > 0);
    const due = active.filter((row) => !charged.has(row.id));
    const sepa = due.filter((row) => row.payment_method === 's'); const other = due.filter((row) => row.payment_method !== 's');
    const settings = getSettings();
    const sum = (rows) => rows.reduce((total, row) => total + row.annual_fee_cents, 0);
    const short = (row) => ({ memberNumber: row.member_number, name: `${row.first_name} ${row.last_name}`, amountCents: row.annual_fee_cents });
    const missingClubSettings = sepa.length ? ['creditorId', 'iban', 'bic'].filter((key) => !settings[key]) : [];
    const incomplete = sepa.filter((row) => !validIban(row.iban) || !row.mandate_reference || !row.mandate_signed_at);
    const ready = due.length > 0 && !missingClubSettings.length && !incomplete.length;
    const expected = createHash('sha256').update(JSON.stringify([period, day, settings, due.map((row) => [row.id, row.updated_at])])).digest('hex').slice(0, 10);
    if (!confirmation) {
      return {
        created: false, year: period, collectionDate: day, sepa: { count: sepa.length, cents: sum(sepa) }, other: { count: other.length, cents: sum(other), members: other.map(short) },
        alreadyCharged: active.length - due.length, leaving: due.filter((row) => row.exit_date).map((row) => ({ ...short(row), exitDate: row.exit_date })),
        missingClubSettings, incompleteMembers: incomplete.map(short), ready, ...(ready ? { confirmation: expected } : {}),
      };
    }
    if (!ready) throw new AppError('Der Beitragslauf ist nicht bereit. Bitte zuerst die Vorschau prüfen.', 409);
    if (confirmation !== expected) throw new AppError('Der Bestand hat sich seit der Vorschau geändert. Bitte neu prüfen.', 409);
    return change(actor, 'run.create', (write) => {
      const now = new Date().toISOString(); const id = crypto.randomUUID();
      const prefix = (settings.sepaMessagePrefix || 'GUT-WEB').replace(/[^A-Za-z0-9+?/:().,'-]/g, '-').slice(0, 20);
      const run = write('run', id, { id, year: period, collection_date: day, source: 'app', message_id: sepa.length ? `${prefix}-${now.replace(/\D/g, '').slice(0, 14)}` : null, created_at: now, updated_at: now });
      for (const row of due) {
        const debit = row.payment_method === 's';
        write('run_item', `${id}:${row.id}`, {
          id: `${id}:${row.id}`, run_id: id, member_id: row.id, year: period, member_number: row.member_number, name: `${row.first_name} ${row.last_name}`,
          contribution_type: row.contribution_type, amount_cents: row.annual_fee_cents, payment_method: row.payment_method || 'b', status: debit ? 'paid' : 'open', paid_at: debit ? day : null,
          ...(debit ? { account_holder: row.account_holder, iban: iban(row.iban), bic: row.bic, mandate_reference: row.mandate_reference, mandate_signed_at: row.mandate_signed_at, original_mandate_reference: originalReference(row) } : {}), updated_at: now,
        });
      }
      return { result: { created: true, run: toRun(run) }, summary: `Beitragslauf ${period} angelegt: ${sepa.length} Lastschriften (${euro(sum(sepa))}), ${other.length} andere (${euro(sum(other))})` };
    });
  }

  // Der erste Abruf wird protokolliert. Danach lässt sich der Lauf nicht mehr versehentlich
  // rückgängig machen. Jeder weitere Abruf liefert dieselbe Datei mit derselben Nachrichten-ID.
  // --- Mandatsreferenzen ---
  // Im Verein ist die Mitgliedsnummer ohne führende Nullen zugleich die Mandatsreferenz.
  const defaultReference = (memberNumber) => memberNumber.replace(/^0+(?=.)/, '');
  const collectedWith = (memberId, reference) => Boolean(db.prepare("SELECT 1 FROM run_items WHERE member_id = ? AND payment_method = 's' AND mandate_reference = ?").get(memberId, reference));
  // Die Bank kennt ein Mandat unter der zuletzt eingezogenen Referenz. Bei Einzügen aus der SPG ist sie nicht gespeichert.
  function previousReference(row) {
    if (!row.mandate_reference || collectedWith(row.id, row.mandate_reference)) return row.mandate_reference;
    if (row.previous_mandate_reference) return row.previous_mandate_reference;
    return db.prepare("SELECT 1 FROM run_items WHERE member_id = ? AND payment_method = 's' AND mandate_reference IS NULL").get(row.id) ? row.mandate_reference : null;
  }
  // Eine geänderte Referenz wird genau einmal gemeldet, beim ersten Einzug danach.
  const originalReference = (row) => (row.previous_mandate_reference && row.previous_mandate_reference !== row.mandate_reference && !collectedWith(row.id, row.mandate_reference) ? row.previous_mandate_reference : null);

  function sepaFile(id, actor) {
    const run = findRun(id);
    if (!run.message_id) throw new AppError('Zu diesem Lauf gibt es keine SEPA-Datei.', 409);
    const items = db.prepare("SELECT * FROM run_items WHERE run_id = ? AND payment_method = 's' ORDER BY member_number").all(id);
    const output = createSepaXml({ run, items, settings: getSettings() });
    if (!run.exported_at) change(actor, 'run.export', (write) => { write('run', id, { exported_at: new Date().toISOString() }); return { result: {}, summary: `SEPA-Datei zum Beitragslauf ${run.year} erstellt` }; });
    return output;
  }

  function setPayments(id, references, { status, paidAt, note }, actor) {
    const run = findRun(id);
    if (!Object.hasOwn(paymentLabels, status)) throw new AppError(`status muss einer dieser Werte sein: ${Object.keys(paymentLabels).join(', ')}.`);
    if (!Array.isArray(references) || !references.length) throw new AppError('Es ist kein Mitglied angegeben.');
    if (paidAt && !date(paidAt)) throw new AppError('Das Zahlungsdatum ist ungültig.');
    const items = references.map((reference) => {
      const item = db.prepare('SELECT * FROM run_items WHERE run_id = ? AND (member_id = ? OR member_number = ?)').get(id, String(reference), String(reference));
      if (!item) throw new AppError(`Mitglied ${reference} ist nicht in diesem Beitragslauf.`, 404);
      if (status === 'returned' && item.payment_method !== 's') throw new AppError(`${item.name} zahlt nicht per Lastschrift.`);
      return item;
    });
    return change(actor, 'run.payment', (write) => {
      const changed = items.map((item) => write('run_item', item.id, { status, paid_at: status === 'paid' ? date(paidAt) || (item.status === 'paid' ? item.paid_at : today()) : null, ...(note === undefined ? {} : { note: text(note, 500) }) }));
      const who = changed.length === 1 ? `${changed[0].name} (${changed[0].member_number})` : `${changed.length} Mitglieder`;
      return { result: { items: changed.map(toItem) }, summary: `Beitrag ${run.year}, ${who}: ${paymentLabels[status]}` };
    });
  }

  // --- Auswertungen, Ehrungen, Briefe ---
  function getStatistics(day = today()) { if (!date(day)) throw new AppError('Der Stichtag ist ungültig.'); return statistics(allMembers(), day); }
  function getAnniversaries(year, milestones = defaultMilestones) {
    const period = integer(year ?? Number(today().slice(0, 4)), 1900, 2200);
    if (period === null) throw new AppError('Das Jahr ist ungültig.');
    return anniversaries(allMembers(), period, milestones);
  }
  function recordHonor(reference, years, year, actor) {
    const row = findMember(reference); const line = `${honorText(years)} (${year})`;
    if (integer(years, 1, 100) === null || integer(year, 1900, 2200) === null) throw new AppError('Jahre oder Jahr sind ungültig.');
    if ((row.honors || '').includes(honorText(years))) throw new AppError('Diese Ehrung ist bereits eingetragen.', 409);
    const { members, changeId } = updateMembers([reference], { honors: [row.honors, line].filter(Boolean).join('\n') }, actor, { action: 'member.honor', verb: 'geehrt' });
    return { member: members[0], changeId };
  }

  const toTemplate = (row) => ({ id: row.id, name: row.name, subject: row.subject, body: row.body });
  const listTemplates = () => ({ templates: db.prepare('SELECT * FROM letter_templates ORDER BY name').all().map(toTemplate) });
  function letterText(input) {
    const subject = text(input.subject, 201); const body = text(input.body, 10_001);
    if (!subject || subject.length > 200) throw new AppError('Der Betreff fehlt oder ist zu lang.');
    if (!body || body.length > 10_000) throw new AppError('Der Text fehlt oder ist zu lang.');
    checkText(subject, body);
    return { subject, body };
  }
  function saveTemplate({ id, ...input }, actor) {
    const before = id ? rowOf('letter_template', id) : null;
    if (id && !before) throw new AppError('Vorlage nicht gefunden.', 404);
    const merged = { ...before, ...input }; const name = text(merged.name, 81);
    if (!name || name.length > 80) throw new AppError('Der Name der Vorlage fehlt oder ist zu lang.');
    return change(actor, 'letter_template.save', (write) => {
      const key = id || crypto.randomUUID();
      const row = write('letter_template', key, { ...(before ? {} : { id: key, updated_at: new Date().toISOString() }), name, ...letterText(merged) });
      return { result: { template: toTemplate(row) }, summary: `Briefvorlage „${name}“ ${before ? 'geändert' : 'angelegt'}` };
    });
  }
  function deleteTemplate(id, actor) {
    const row = rowOf('letter_template', id);
    if (!row) throw new AppError('Vorlage nicht gefunden.', 404);
    return change(actor, 'letter_template.delete', (write) => { write('letter_template', id, null); return { result: { ok: true }, summary: `Briefvorlage „${row.name}“ gelöscht` }; });
  }
  const letterMembers = (row) => JSON.parse(row.member_ids).map((id) => rowOf('member', id)).filter(Boolean);
  const toLetter = (row) => ({ id: row.id, title: row.title, letterDate: row.letter_date, subject: row.subject, recipients: letterMembers(row).length, createdAt: row.created_at, printPath: `/api/letters/${row.id}/print` });
  const listLetters = () => ({ letters: db.prepare('SELECT * FROM letters ORDER BY created_at DESC LIMIT 100').all().map(toLetter) });
  function renderLetters(row) {
    const settings = getSettings();
    const open = db.prepare("SELECT coalesce(sum(amount_cents), 0) AS cents FROM run_items WHERE member_id = ? AND status IN ('open', 'returned')");
    return letterMembers(row).map((member) => renderLetter(row, member, settings, open.get(member.id).cents));
  }
  function createLetters({ templateId, members: references, letterDate = today(), title, ...input }, actor) {
    const template = templateId ? rowOf('letter_template', templateId) : null;
    if (templateId && !template) throw new AppError('Vorlage nicht gefunden.', 404);
    if (!Array.isArray(references) || !references.length || references.length > 500) throw new AppError('Bitte 1 bis 500 Empfänger angeben.');
    if (!date(letterDate)) throw new AppError('Das Briefdatum ist ungültig.');
    const members = [...new Map(references.map((reference) => { const row = findMember(String(reference)); return [row.id, row]; })).values()];
    const deleted = members.find((row) => row.archived_at);
    if (deleted) throw new AppError(`${label(deleted)} ist gelöscht.`, 409);
    const content = letterText({ subject: input.subject ?? template?.subject, body: input.body ?? template?.body });
    return change(actor, 'letter.create', (write) => {
      const now = new Date().toISOString(); const id = crypto.randomUUID(); const heading = text(title, 100) || template?.name || content.subject.slice(0, 100);
      const row = write('letter', id, { id, title: heading, ...content, letter_date: letterDate, member_ids: JSON.stringify(members.map((member) => member.id)), created_at: now, updated_at: now });
      const rendered = renderLetters(row);
      return { result: { letter: toLetter(row), example: rendered[0], withoutAddress: rendered.filter((entry) => !entry.addressComplete).map(({ memberNumber, name }) => ({ memberNumber, name })) }, summary: `Briefe „${heading}“ für ${members.length} ${members.length === 1 ? 'Mitglied' : 'Mitglieder'} erstellt` };
    });
  }
  function deleteLetter(id, actor) {
    const row = rowOf('letter', id);
    if (!row) throw new AppError('Briefe nicht gefunden.', 404);
    return change(actor, 'letter.delete', (write) => { write('letter', id, null); return { result: { ok: true }, summary: `Briefe „${row.title}“ gelöscht` }; });
  }
  function printLetters(id) {
    const row = rowOf('letter', id);
    if (!row) throw new AppError('Briefe nicht gefunden.', 404);
    return letterPage(renderLetters(row), row, getSettings());
  }

  // Frühere Einzüge aus der SPG. Bereits übernommene Läufe bleiben, wie sie sind.
  function importRuns(runs, actor) {
    return change(actor, 'spg.import_runs', (write) => {
      let imported = 0; let count = 0; const now = new Date().toISOString();
      for (const run of runs) {
        const id = `spg:${run.id}`; const day = date(run.date);
        if (!day) throw new AppError('Ein Beitragslauf hat kein gültiges Datum.');
        if (rowOf('run', id)) continue;
        const year = Number(day.slice(0, 4));
        write('run', id, { id, year, collection_date: day, source: 'spg', created_at: now, updated_at: now });
        for (const item of run.items) {
          const memberNumber = text(item.memberNumber, 20);
          const member = db.prepare('SELECT id FROM members WHERE member_number = ?').get(memberNumber);
          const memberId = member?.id || `spg:${memberNumber}`;
          write('run_item', `${id}:${memberId}`, { id: `${id}:${memberId}`, run_id: id, member_id: memberId, year, member_number: memberNumber, name: text(item.name, 80) || memberNumber, contribution_type: text(item.contributionType, 70), amount_cents: item.amountCents, payment_method: item.paymentMethod, status: item.status, paid_at: item.paidAt || null, note: text(item.note, 500), updated_at: now });
          count += 1;
        }
        imported += 1;
      }
      return { result: { imported, items: count }, summary: `SPG-Übernahme: ${imported} Beitragsläufe mit ${count} Beiträgen` };
    });
  }

  // Bestand aus der alten SPG übernehmen. Lokal geänderte Mitglieder bleiben unberührt.
  function importSpg(members, actor) {
    return change(actor, 'spg.import', (write) => {
      let imported = 0; let updated = 0; let skipped = 0; const now = new Date().toISOString();
      for (const raw of members) {
        const memberNumber = text(raw.memberNumber, 20); const entryDate = raw.entryDate ? date(raw.entryDate) : '';
        const existing = memberNumber && db.prepare('SELECT * FROM members WHERE member_number = ?').get(memberNumber);
        if (!memberNumber || entryDate === null || (existing && (!existing.spg_synced_at || existing.archived_at))) { skipped += 1; continue; }
        const values = Object.fromEntries(memberFields.map(([api, column, max]) => [column, text(api === 'customFields' && typeof raw[api] === 'object' ? JSON.stringify(raw[api] ?? {}) : raw[api], max) ?? emptyDefaults[column] ?? null]));
        Object.assign(values, { entry_date: entryDate, annual_fee_cents: integer(raw.annualFeeCents, 0, 10_000_000) ?? 0, image_consent: raw.imageConsent ? 1 : 0, email_consent: raw.emailConsent ? 1 : 0 });
        if (existing) { write('member', existing.id, values); updated += 1; } else {
          write('member', `spg:${memberNumber}`, { id: `spg:${memberNumber}`, member_number: memberNumber, ...values, spg_synced_at: now, created_at: now, updated_at: now }); imported += 1;
        }
      }
      return { result: { ok: true, imported, updated, skipped, total: members.length }, summary: `SPG-Import: ${imported} neu, ${updated} geprüft, ${skipped} übersprungen` };
    });
  }

  return {
    listMembers: () => allMembers().filter((row) => !row.archived_at).map(toMember), listDeleted: () => allMembers().filter((row) => row.archived_at).map(toMember),
    getMember: (reference) => { const row = findMember(reference); return { ...toMember(row), age: ageOn(row.birth_date), issues: issuesOf(row, typeMap()), payments: db.prepare('SELECT * FROM run_items WHERE member_id = ? ORDER BY year DESC').all(row.id).map((item) => ({ runId: item.run_id, ...toItem(item) })) }; },
    createMember, updateMembers, setArchived, purgeMember, searchMembers, overview, listTypes, saveType, deleteType, getSettings, updateSettings,
    listChanges, getChange, undoChange, listRuns, getRun, createRun, sepaFile, setPayments, importRuns, importSpg,
    getStatistics, getAnniversaries, recordHonor, listTemplates, saveTemplate, deleteTemplate, listLetters, createLetters, deleteLetter, printLetters,
  };
}
