// SEPA-Lastschriftdatei (pain.008) aus einem gespeicherten Beitragslauf.
import { AppError, iban, validIban } from './values.mjs';

export function createSepaXml({ run, items, settings, format: wanted }) {
  const format = wanted === 'pain.008.001.02' ? wanted : 'pain.008.001.08';
  if (!items.length) throw new AppError('Der Beitragslauf enthält keine Lastschriften.', 409);
  if (!validIban(settings.iban)) throw new AppError('Die Vereins-IBAN ist ungültig.');
  if (!settings.creditorId || !settings.bic) throw new AppError('Gläubiger-ID oder Vereins-BIC fehlt.');
  const invalid = items.find((item) => !validIban(item.iban) || !item.mandate_reference || !item.mandate_signed_at);
  if (invalid) throw new AppError(`Die SEPA-Angaben bei ${invalid.member_number} sind unvollständig oder ungültig.`, 409);
  const id = xml(run.message_id); const day = run.collection_date; const club = xml(settings.clubName.slice(0, 70));
  const total = money(items.reduce((sum, item) => sum + item.amount_cents, 0));
  const bicTag = format.endsWith('.08') ? 'BICFI' : 'BIC';
  const transactions = items.map((item, index) => `<DrctDbtTxInf><PmtId><EndToEndId>${xml(`${item.member_number}-${day.replaceAll('-', '')}-${index + 1}`.slice(0, 35))}</EndToEndId></PmtId><InstdAmt Ccy="EUR">${money(item.amount_cents)}</InstdAmt><DrctDbtTx><MndtRltdInf><MndtId>${xml(item.mandate_reference)}</MndtId><DtOfSgntr>${xml(item.mandate_signed_at)}</DtOfSgntr></MndtRltdInf></DrctDbtTx><DbtrAgt><FinInstnId>${item.bic ? `<${bicTag}>${xml(item.bic)}</${bicTag}>` : '<Othr><Id>NOTPROVIDED</Id></Othr>'}</FinInstnId></DbtrAgt><Dbtr><Nm>${xml((item.account_holder || item.name).slice(0, 70))}</Nm></Dbtr><DbtrAcct><Id><IBAN>${xml(iban(item.iban))}</IBAN></Id></DbtrAcct><RmtInf><Ustrd>${xml(`Mitgliedsbeitrag ${run.year} Mitglied ${item.member_number}`)}</Ustrd></RmtInf></DrctDbtTxInf>`).join('');
  return {
    messageId: run.message_id,
    xml: `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:${format}"><CstmrDrctDbtInitn><GrpHdr><MsgId>${id}</MsgId><CreDtTm>${run.created_at}</CreDtTm><NbOfTxs>${items.length}</NbOfTxs><CtrlSum>${total}</CtrlSum><InitgPty><Nm>${club}</Nm></InitgPty></GrpHdr><PmtInf><PmtInfId>${id}</PmtInfId><PmtMtd>DD</PmtMtd><BtchBookg>true</BtchBookg><NbOfTxs>${items.length}</NbOfTxs><CtrlSum>${total}</CtrlSum><PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>RCUR</SeqTp></PmtTpInf><ReqdColltnDt>${day}</ReqdColltnDt><Cdtr><Nm>${club}</Nm></Cdtr><CdtrAcct><Id><IBAN>${xml(iban(settings.iban))}</IBAN></Id></CdtrAcct><CdtrAgt><FinInstnId><${bicTag}>${xml(settings.bic)}</${bicTag}></FinInstnId></CdtrAgt><ChrgBr>SLEV</ChrgBr><CdtrSchmeId><Id><PrvtId><Othr><Id>${xml(settings.creditorId)}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>${transactions}</PmtInf></CstmrDrctDbtInitn></Document>`,
  };
}
function xml(value) { return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;'); }
function money(cents) { return (cents / 100).toFixed(2); }
