// Konsistente Kopie der Datenbank vor einem Update: node server/backup.mjs
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

process.umask(0o077);
const dataDir = resolve(process.env.DATA_DIR || './data');
const target = join(dataDir, 'backups');
mkdirSync(target, { recursive: true });
const file = join(target, `verein-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}.sqlite`);
const db = new DatabaseSync(join(dataDir, 'verein.sqlite'));
db.exec('PRAGMA busy_timeout = 10000');
db.prepare('VACUUM INTO ?').run(file);
db.close();
const copy = new DatabaseSync(file, { readOnly: true });
const check = copy.prepare('PRAGMA quick_check').get().quick_check;
copy.close();
if (check !== 'ok') { rmSync(file); throw new Error('Die Sicherung ist beschädigt.'); }
const old = readdirSync(target).filter((name) => /^verein-\d{8}T\d{6}\.sqlite$/.test(name)).sort().slice(0, -14);
for (const name of old) rmSync(join(target, name));
console.log(file);
