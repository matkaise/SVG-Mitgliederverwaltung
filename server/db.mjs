import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Migrationen nur anhängen, nie ändern. Sie bleiben additiv, damit nach einem
// fehlgeschlagenen Update das vorherige Image mit derselben Datenbank läuft.
const migrations = [
  `CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    member_number TEXT NOT NULL UNIQUE,
    salutation TEXT, title TEXT,
    first_name TEXT NOT NULL, last_name TEXT NOT NULL,
    gender TEXT, birth_date TEXT,
    street TEXT, postal_code TEXT, city TEXT,
    country TEXT NOT NULL DEFAULT 'DE',
    phone_private TEXT, phone_mobile TEXT, phone_business TEXT,
    email TEXT, website TEXT,
    entry_date TEXT NOT NULL, exit_date TEXT, exit_reason TEXT,
    department TEXT NOT NULL DEFAULT 'Fussball', department_entry_date TEXT,
    contribution_type TEXT NOT NULL,
    annual_fee_cents INTEGER NOT NULL DEFAULT 0,
    payment_frequency TEXT NOT NULL DEFAULT 'j',
    payment_method TEXT NOT NULL DEFAULT 's',
    account_holder TEXT, iban TEXT, bic TEXT,
    mandate_reference TEXT, mandate_signed_at TEXT,
    sepa_sequence TEXT NOT NULL DEFAULT 'RCUR',
    function_name TEXT, honors TEXT, alternate_address TEXT,
    custom_fields TEXT NOT NULL DEFAULT '{}',
    notes TEXT, privacy_consent_at TEXT,
    image_consent INTEGER NOT NULL DEFAULT 0,
    email_consent INTEGER NOT NULL DEFAULT 0,
    spg_synced_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS club_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    club_name TEXT NOT NULL,
    creditor_id TEXT, iban TEXT, bic TEXT,
    sepa_message_prefix TEXT NOT NULL DEFAULT 'GUT-WEB',
    updated_at TEXT NOT NULL
  );
  INSERT OR IGNORE INTO club_settings (id, club_name, sepa_message_prefix, updated_at)
  VALUES (1, 'GUT Verein', 'GUT-WEB', datetime('now'));`,

  `ALTER TABLE members ADD COLUMN archived_at TEXT;
  CREATE TABLE contribution_types (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    annual_fee_cents INTEGER NOT NULL CHECK (annual_fee_cents >= 0),
    min_age INTEGER, max_age INTEGER,
    updated_at TEXT NOT NULL
  );
  INSERT INTO contribution_types VALUES
    ('01', 'Erwachsene aktive Mitglieder', 8000, 18, NULL, datetime('now')),
    ('02', 'Inaktive/fördernde Mitglieder', 1500, NULL, NULL, datetime('now')),
    ('03', 'Jugendliche bis 17 Jahren', 6000, NULL, 17, datetime('now')),
    ('04', 'Familienmitgliedschaft', 4000, NULL, NULL, datetime('now'));
  CREATE TABLE changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    summary TEXT NOT NULL,
    undoes INTEGER REFERENCES changes(id),
    undone_by INTEGER REFERENCES changes(id)
  );
  CREATE TABLE change_rows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    change_id INTEGER NOT NULL REFERENCES changes(id),
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    before TEXT, after TEXT
  );
  CREATE INDEX change_rows_change ON change_rows(change_id);
  CREATE INDEX change_rows_entity ON change_rows(entity, entity_id);`,
  // Ein Mitglied zahlt je Beitragsjahr höchstens einmal: UNIQUE (member_id, year).
  // member_id ohne Fremdschlüssel, weil Buchungen ein endgültig gelöschtes Mitglied überdauern.
  `CREATE TABLE contribution_runs (
    id TEXT PRIMARY KEY,
    year INTEGER NOT NULL,
    collection_date TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'app',
    message_id TEXT UNIQUE,
    exported_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE run_items (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES contribution_runs(id),
    member_id TEXT NOT NULL,
    year INTEGER NOT NULL,
    member_number TEXT NOT NULL, name TEXT NOT NULL,
    contribution_type TEXT,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    payment_method TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'paid', 'returned', 'waived')),
    paid_at TEXT, note TEXT,
    account_holder TEXT, iban TEXT, bic TEXT, mandate_reference TEXT, mandate_signed_at TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (member_id, year)
  );
  CREATE INDEX run_items_run ON run_items(run_id);`,
  `ALTER TABLE club_settings ADD COLUMN sender_address TEXT;
  ALTER TABLE club_settings ADD COLUMN letter_signature TEXT;
  CREATE TABLE letter_templates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, subject TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE letters (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
    letter_date TEXT NOT NULL, member_ids TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  INSERT INTO letter_templates VALUES
    ('welcome', 'Begrüßung', 'Willkommen im Verein', '{{anrede}},' || char(10) || char(10) || 'herzlich willkommen im {{verein}}! Wir führen die Mitgliedschaft seit dem {{eintritt}} unter der Mitgliedsnummer {{mitgliedsnummer}}. Diese Nummer ist zugleich die Referenz des SEPA-Mandats.' || char(10) || char(10) || 'Der Jahresbeitrag beträgt derzeit {{beitrag}} ({{beitragsart}}).', datetime('now')),
    ('anniversary', 'Jubiläum', '{{jahre}} Jahre Mitgliedschaft', '{{anrede}},' || char(10) || char(10) || 'seit {{jahre}} Jahren besteht die Mitgliedschaft im {{verein}}. Dafür danken wir herzlich und gratulieren zu diesem Jubiläum.', datetime('now')),
    ('birthday', 'Geburtstag', 'Herzlichen Glückwunsch zum {{alter}}. Geburtstag', '{{anrede}},' || char(10) || char(10) || 'der {{verein}} gratuliert herzlich zum {{alter}}. Geburtstag und wünscht alles Gute, vor allem Gesundheit.', datetime('now')),
    ('reminder', 'Beitragserinnerung', 'Offener Mitgliedsbeitrag', '{{anrede}},' || char(10) || char(10) || 'für die Mitgliedsnummer {{mitgliedsnummer}} ist noch ein Beitrag von {{offen}} offen. Bitte überweisen Sie den Betrag innerhalb von 14 Tagen oder melden Sie sich bei uns.' || char(10) || char(10) || 'Falls sich die Zahlung mit diesem Schreiben überschnitten hat, betrachten Sie es bitte als gegenstandslos.', datetime('now')),
    ('farewell', 'Austrittsbestätigung', 'Bestätigung des Austritts', '{{anrede}},' || char(10) || char(10) || 'wir bestätigen den Austritt aus dem {{verein}} zum {{austritt}} (Mitgliedsnummer {{mitgliedsnummer}}).' || char(10) || char(10) || 'Vielen Dank für die gemeinsame Zeit.', datetime('now'));`,
  `ALTER TABLE members ADD COLUMN previous_mandate_reference TEXT;
  ALTER TABLE run_items ADD COLUMN original_mandate_reference TEXT;`,
];

export function openDatabase(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'verein.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;');
  let version = db.prepare('PRAGMA user_version').get().user_version;
  while (version < migrations.length) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migrations[version]);
      version += 1;
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return db;
}
