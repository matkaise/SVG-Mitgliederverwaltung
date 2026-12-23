// Übernimmt einen Auszug aus einer SPG-Sicherung: node server/import-spg.mjs < auszug.json
// { members: [...], settings: {...}, runs: [{ id, date, items: [...] }] }, alle Teile optional.
// Mehrfaches Ausführen ist unschädlich. Ausgegeben werden nur Zählwerte.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase } from './db.mjs';
import { createStore } from './store.mjs';

process.umask(0o077);
const input = JSON.parse(readFileSync(0, 'utf8'));
const db = openDatabase(resolve(process.env.DATA_DIR || './data'));
const store = createStore(db);
if (input.members) console.log('Mitglieder', store.importSpg(input.members, 'app'));
if (input.settings) console.log('Einstellungen, Protokoll', store.updateSettings(input.settings, 'app').changeId);
if (input.runs) console.log('Beitragsläufe', store.importRuns(input.runs, 'app'));
db.close();
