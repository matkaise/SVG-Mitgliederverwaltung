// Auswertungen und Briefe. Nur Berechnung, keine Datenbankzugriffe.
import { AppError, ageOn, date } from './values.mjs';

export const defaultMilestones = [25, 40, 50, 60, 70, 75];
const ageGroups = [[0, 6], [7, 14], [15, 18], [19, 26], [27, 40], [41, 60], [61, null]];
const activeOn = (row, day) => !row.archived_at && !(row.entry_date > day) && !(row.exit_date && row.exit_date <= day);
const genderOf = (row) => (['m', 'w', 'd'].includes(row.gender?.toLowerCase()) ? row.gender.toLowerCase() : row.salutation === 'Herr' ? 'm' : row.salutation === 'Frau' ? 'w' : 'unknown');
const person = (row) => ({ id: row.id, memberNumber: row.member_number, name: `${row.first_name} ${row.last_name}` });

// Altersgruppen nach Jahrgang (Alter, das im Stichtagsjahr erreicht wird), wie bei Verbandsmeldungen üblich.
export function statistics(rows, day) {
  const members = rows.filter((row) => activeOn(row, day)); const year = Number(day.slice(0, 4));
  const count = (list) => { const result = { total: list.length, m: 0, w: 0, d: 0, unknown: 0 }; for (const row of list) result[genderOf(row)] += 1; return result; };
  const born = (row) => (date(row.birth_date) ? year - Number(row.birth_date.slice(0, 4)) : null);
  const ages = members.map((row) => ageOn(row.birth_date, day)).filter((age) => age !== null);
  const years = Array.from({ length: 10 }, (_, index) => year - 9 + index);
  return {
    date: day, members: count(members), averageAge: ages.length ? Math.round((ages.reduce((sum, age) => sum + age, 0) / ages.length) * 10) / 10 : null,
    ageGroups: [...ageGroups.map(([from, to]) => ({ from, to, ...count(members.filter((row) => born(row) !== null && born(row) >= from && (to === null || born(row) <= to))) })), { from: null, to: null, ...count(members.filter((row) => born(row) === null)) }],
    contributionTypes: [...new Set(members.map((row) => row.contribution_type))].sort().map((name) => ({ name, ...count(members.filter((row) => row.contribution_type === name)) })),
    development: years.map((value) => {
      const end = value === year ? day : `${value}-12-31`; const prefix = String(value);
      return { year: value, members: rows.filter((row) => activeOn(row, end)).length, joined: rows.filter((row) => !row.archived_at && row.entry_date?.startsWith(prefix) && row.entry_date <= end).length, left: rows.filter((row) => !row.archived_at && row.exit_date?.startsWith(prefix) && row.exit_date <= end).length };
    }),
  };
}

export const honorText = (years) => `${years} Jahre Mitgliedschaft`;
export function anniversaries(rows, year, milestones = defaultMilestones) {
  const members = rows.filter((row) => activeOn(row, `${year}-12-31`));
  const membership = members.filter((row) => date(row.entry_date)).map((row) => ({ ...person(row), years: year - Number(row.entry_date.slice(0, 4)), date: `${year}-${row.entry_date.slice(5)}`, row }))
    .filter((entry) => milestones.includes(entry.years)).map(({ row, ...entry }) => ({ ...entry, honored: (row.honors || '').includes(honorText(entry.years)) }));
  const birthdays = members.filter((row) => date(row.birth_date)).map((row) => ({ ...person(row), age: year - Number(row.birth_date.slice(0, 4)), date: `${year}-${row.birth_date.slice(5)}` }))
    .filter(({ age }) => age === 18 || (age >= 50 && age % 10 === 0) || (age >= 75 && age % 5 === 0));
  return { year, milestones, membership: membership.sort((a, b) => b.years - a.years || a.date.localeCompare(b.date)), birthdays: birthdays.sort((a, b) => a.date.localeCompare(b.date)) };
}

const german = (day) => (date(day) ? day.split('-').reverse().join('.') : '');
const euro = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
export const placeholders = ['anrede', 'vorname', 'nachname', 'mitgliedsnummer', 'eintritt', 'austritt', 'jahre', 'alter', 'beitragsart', 'beitrag', 'offen', 'verein', 'jahr', 'datum'];
const placeholder = /\{\{\s*([^{}]*?)\s*\}\}/g;
export function checkText(...texts) {
  for (const text of texts) for (const [, name] of String(text).matchAll(placeholder)) if (!placeholders.includes(name.toLowerCase())) throw new AppError(`Den Platzhalter {{${name}}} gibt es nicht. Möglich sind: ${placeholders.join(', ')}.`);
}
export function renderLetter(letter, row, settings, openCents) {
  const minor = (ageOn(row.birth_date, letter.letter_date) ?? 18) < 18; const name = `${row.first_name} ${row.last_name}`; const year = Number(letter.letter_date.slice(0, 4));
  const greeting = minor ? `Liebe Eltern von ${row.first_name}` : row.salutation === 'Herr' ? `Sehr geehrter Herr ${row.last_name}` : row.salutation === 'Frau' ? `Sehr geehrte Frau ${row.last_name}` : `Guten Tag ${name}`;
  const values = {
    anrede: greeting, vorname: row.first_name, nachname: row.last_name, mitgliedsnummer: row.member_number, eintritt: german(row.entry_date), austritt: german(row.exit_date),
    jahre: date(row.entry_date) ? String(year - Number(row.entry_date.slice(0, 4))) : '', alter: date(row.birth_date) ? String(year - Number(row.birth_date.slice(0, 4))) : '',
    beitragsart: row.contribution_type, beitrag: euro(row.annual_fee_cents), offen: euro(openCents), verein: settings.clubName, jahr: String(year), datum: german(letter.letter_date),
  };
  const fill = (text) => text.replace(placeholder, (_, key) => values[key.toLowerCase()] ?? '');
  const country = { CH: 'SCHWEIZ', A: 'ÖSTERREICH', AT: 'ÖSTERREICH', F: 'FRANKREICH', FR: 'FRANKREICH' }[row.country];
  const address = row.alternate_address?.trim() ? row.alternate_address.trim().split('\n').map((line) => line.trim()).filter(Boolean)
    : [minor ? 'An die Eltern von' : row.salutation === 'Herr' ? 'Herrn' : row.salutation, [row.title, name].filter(Boolean).join(' '), row.street, [row.postal_code, row.city].filter(Boolean).join(' '), country].filter(Boolean);
  return { memberNumber: row.member_number, name, address, addressComplete: Boolean(row.alternate_address?.trim() || (row.street && row.postal_code && row.city)), subject: fill(letter.subject), body: fill(letter.body) };
}

const html = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
// Druckseite nach DIN 5008 Form B, passend für Fensterumschläge.
export function letterPage(letters, letter, settings) {
  const sender = [settings.clubName, settings.senderAddress].filter(Boolean).join(' · ');
  const closing = settings.letterSignature || `Mit sportlichen Grüßen\n\n\n${settings.clubName}`;
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${html(letter.title)}</title><style>
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#ddd;font:11pt/1.45 Arial,Helvetica,sans-serif;color:#000}
.bar{position:sticky;top:0;padding:12px 20px;background:#17150f;color:#fff;display:flex;gap:16px;align-items:center}.bar button{padding:9px 18px;border:0;border-radius:8px;background:#c8102e;color:#fff;font:600 14px Arial;cursor:pointer}
article{position:relative;width:210mm;min-height:297mm;margin:10mm auto;padding:27mm 20mm 20mm 25mm;background:#fff;break-after:page}article:last-child{break-after:auto}
.club{position:absolute;top:15mm;right:20mm;font-weight:700;font-size:13pt}.address{position:absolute;left:20mm;top:45mm;width:85mm;height:45mm;padding:0 5mm}
.sender{height:17.7mm;display:flex;align-items:flex-end;font-size:7pt;padding-bottom:1mm;text-decoration:underline}.date{margin-top:71mm;text-align:right}h1{font-size:11pt;margin:8mm 0}.text{white-space:pre-wrap;overflow-wrap:anywhere}.closing{margin-top:8mm;white-space:pre-wrap;break-inside:avoid}
@media print{body{background:#fff}.bar{display:none}article{margin:0;width:auto}}
</style></head><body><div class="bar"><button onclick="print()">Drucken oder als PDF speichern</button><span>${letters.length} ${letters.length === 1 ? 'Brief' : 'Briefe'}</span></div>${letters.map((entry) => `<article><div class="club">${html(settings.clubName)}</div><div class="address"><div class="sender">${html(sender)}</div>${entry.address.map((line) => `<div>${html(line)}</div>`).join('')}</div><div class="date">${html(german(letter.letter_date))}</div><h1>${html(entry.subject)}</h1><div class="text">${html(entry.body)}</div><div class="closing">${html(closing)}</div></article>`).join('')}</body></html>`;
}
