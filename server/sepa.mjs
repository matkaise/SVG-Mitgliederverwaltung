// SEPA-Lastschriftdatei (pain.008.001.08) aus einem gespeicherten Beitragslauf.
// Aufbau wie die SPG-Dateien, die die Bank bisher angenommen hat.
import { AppError, iban, validIban } from './values.mjs';

export function createSepaXml({ run, items, settings }) {
  if (!items.length) throw new AppError('Der Beitragslauf enthält keine Lastschriften.', 409);
  if (!validIban(settings.iban)) throw new AppError('Die Vereins-IBAN ist ungültig.');
  if (!settings.creditorId || !settings.bic) throw new AppError('Gläubiger-ID oder Vereins-BIC fehlt.');
  const invalid = items.find((item) => !validIban(item.iban) || !item.mandate_reference || !item.mandate_signed_at);
  if (invalid) throw new AppError(`Die SEPA-Angaben bei ${invalid.member_number} sind unvollständig oder ungültig.`, 409);
  const id = xml(run.message_id); const day = run.collection_date; const club = plain(settings.clubName, 70);
  const total = money(items.reduce((sum, item) => sum + item.amount_cents, 0));
  const transactions = items.map((item, index) => {
    const holder = item.account_holder || item.name;
    // Es zählt nur die IBAN. Eine veraltete BIC würde sonst zur Ablehnung führen.
    return `<DrctDbtTxInf><PmtId><EndToEndId>${plain(`${item.member_number}-${day.replaceAll('-', '')}-${index + 1}`, 35)}</EndToEndId></PmtId><InstdAmt Ccy="EUR">${money(item.amount_cents)}</InstdAmt><DrctDbtTx><MndtRltdInf><MndtId>${plain(item.mandate_reference, 35)}</MndtId><DtOfSgntr>${xml(item.mandate_signed_at)}</DtOfSgntr>${item.original_mandate_reference ? `<AmdmntInd>true</AmdmntInd><AmdmntInfDtls><OrgnlMndtId>${plain(item.original_mandate_reference, 35)}</OrgnlMndtId></AmdmntInfDtls>` : ''}</MndtRltdInf></DrctDbtTx><DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt><Dbtr><Nm>${plain(holder, 70)}</Nm></Dbtr><DbtrAcct><Id><IBAN>${xml(iban(item.iban))}</IBAN></Id></DbtrAcct>${holder === item.name ? '' : `<UltmtDbtr><Nm>${plain(item.name, 70)}</Nm></UltmtDbtr>`}<RmtInf><Ustrd>${plain(`Mitgliedsbeitrag ${run.year} ${item.name}, Mitglied ${item.member_number}, ${settings.clubName}`, 140)}</Ustrd></RmtInf></DrctDbtTxInf>`;
  }).join('');
  return {
    messageId: run.message_id,
    xml: `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08"><CstmrDrctDbtInitn><GrpHdr><MsgId>${id}</MsgId><CreDtTm>${run.created_at}</CreDtTm><NbOfTxs>${items.length}</NbOfTxs><CtrlSum>${total}</CtrlSum><InitgPty><Nm>${club}</Nm></InitgPty></GrpHdr><PmtInf><PmtInfId>${id}</PmtInfId><PmtMtd>DD</PmtMtd><BtchBookg>true</BtchBookg><NbOfTxs>${items.length}</NbOfTxs><CtrlSum>${total}</CtrlSum><PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>RCUR</SeqTp></PmtTpInf><ReqdColltnDt>${day}</ReqdColltnDt><Cdtr><Nm>${club}</Nm></Cdtr><CdtrAcct><Id><IBAN>${xml(iban(settings.iban))}</IBAN></Id></CdtrAcct><CdtrAgt><FinInstnId><BICFI>${xml(settings.bic)}</BICFI></FinInstnId></CdtrAgt><ChrgBr>SLEV</ChrgBr><CdtrSchmeId><Id><PrvtId><Othr><Id>${xml(settings.creditorId)}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>${transactions}</PmtInf></CstmrDrctDbtInitn></Document>`,
  };
}
function xml(value) { return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;'); }
function money(cents) { return (cents / 100).toFixed(2); }
// Nur der SEPA-Grundzeichensatz wird überall angenommen.
export function plain(value, max) {
  const replaced = String(value ?? '').replace(/[äöüÄÖÜßæøœ&]/g, (char) => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss', æ: 'ae', ø: 'o', œ: 'oe', '&': '+' })[char]);
  return xml(replaced.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9+?/:().,' -]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim());
}
