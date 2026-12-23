export function text(value, max) { if (value === null || value === undefined) return null; const result = String(value).trim(); return result ? result.slice(0, max) : null; }
export function date(value) {
  const result = text(value, 11);
  if (!result || !/^\d{4}-\d{2}-\d{2}$/.test(result)) return null;
  const parsed = new Date(`${result}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === result ? result : null;
}
export function integer(value, min, max) { if (value === null || value === '' || typeof value === 'boolean') return null; const result = Number(value); return Number.isInteger(result) && result >= min && result <= max ? result : null; }
export function iban(value) { return String(value ?? '').replace(/\s+/g, '').toUpperCase(); }
export function validIban(value) {
  const normalized = iban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(normalized)) return false;
  let remainder = 0;
  for (const char of normalized.slice(4) + normalized.slice(0, 4)) {
    for (const digit of /\d/.test(char) ? char : String(char.charCodeAt(0) - 55)) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}
export function safeJson(value) { try { return JSON.parse(value || '{}'); } catch { return {}; } }
export function today() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
export function ageOn(birthDate, day = today()) {
  if (!date(birthDate)) return null;
  return Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (day.slice(5) < birthDate.slice(5) ? 1 : 0);
}
export class AppError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
