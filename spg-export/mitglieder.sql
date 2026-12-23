SET QUOTED_IDENTIFIER ON;
SELECT
  RTRIM(m.MitgliedID) AS memberNumber,
  m.Anrede AS salutation,
  m.Titel AS title,
  m.Vorname AS firstName,
  m.Nachname AS lastName,
  m.Geschlecht AS gender,
  CONVERT(varchar(10), m.Geburtsdatum, 23) AS birthDate,
  m.Strasse AS street,
  m.PLZ AS postalCode,
  m.Ort AS city,
  RTRIM(m.Land) AS country,
  m.Telefon_Privat AS phonePrivate,
  m.Handy_1 AS phoneMobile,
  m.Telefon_Dienstlich AS phoneBusiness,
  m.Email AS email,
  m.Homepage AS website,
  CONVERT(varchar(10), m.Eintritt_Datum, 23) AS entryDate,
  CONVERT(varchar(10), m.Austritt_Datum, 23) AS exitDate,
  m.Kuendigung_Grund AS exitReason,
  RTRIM(ab.AbteilungID) AS departmentCode,
  a.AbteilungBezeichnung AS department,
  CONVERT(varchar(10), mab.Datum_Eintritt, 23) AS departmentEntryDate,
  ab.Beitragsart AS contributionType,
  CONVERT(int, ROUND(CASE mab.ZahlweiseID
    WHEN 'm' THEN ab.monatlich * 12
    WHEN 'v' THEN ab.vierteljahr * 4
    WHEN 'h' THEN ab.halbjahr * 2
    ELSE ab.jahr END * 100, 0)) AS annualFeeCents,
  mab.ZahlweiseID AS paymentFrequency,
  m.Zahlart AS paymentMethod,
  m.Zahler AS accountHolder,
  m.IBAN_Nr AS iban,
  m.BIC_Nr AS bic,
  m.Sepa_Mandats_Ref AS mandateReference,
  CONVERT(varchar(10), m.Sepa_Datum_Mandats_Ref, 23) AS mandateSignedAt,
  CASE m.Sepa_kz_ausfuehrung WHEN 'e' THEN 'FRST' ELSE 'RCUR' END AS sepaSequence,
  STUFF((SELECT '; ' + RTRIM(f.FunkBezeichnung)
    FROM dbo.tbl_Mitglied_Funktion mf
    JOIN dbo.tbl_Funktion f ON f.FunkID = mf.FunktionID
    WHERE mf.MitgliedID = m.MitgliedID AND mf.Geloescht = 0
    FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS functionName,
  STUFF((SELECT '; ' + RTRIM(e.EhrungBezeichnung) +
      CASE WHEN me.EhrungDatum IS NULL THEN '' ELSE ' (' + CONVERT(varchar(10), me.EhrungDatum, 104) + ')' END
    FROM dbo.tbl_Mitglied_Ehrung me
    JOIN dbo.tbl_Ehrung e ON e.EhrungID = me.EhrungID
    WHERE me.MitgliedID = m.MitgliedID AND me.Geloescht = 0
    FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS honors,
  LTRIM(RTRIM(CONCAT(m.Post_Anrede, CHAR(10), m.Post_Titel, ' ', m.Post_Vorname, ' ', m.Post_Nachname,
    CHAR(10), m.Post_Zusatzadresse, CHAR(10), m.Post_Strasse, CHAR(10), m.Post_PLZ, ' ', m.Post_Ort,
    CHAR(10), RTRIM(m.Post_Land)))) AS alternateAddress,
  m.Benutzerfeld_01, m.Benutzerfeld_02, m.Benutzerfeld_03, m.Benutzerfeld_04, m.Benutzerfeld_05,
  m.Benutzerfeld_06, m.Benutzerfeld_07, m.Benutzerfeld_08, m.Benutzerfeld_09, m.Benutzerfeld_10,
  COALESCE(m.Bemerkungen, m.Notiz) AS notes,
  CONVERT(varchar(10), m.DSGVOZugestimmtAm, 23) AS privacyConsentAt,
  CONVERT(bit, COALESCE(m.DSGVOZugestimmt, 0)) AS privacyConsent
FROM dbo.tbl_Mitglied m
OUTER APPLY (
  SELECT TOP 1 x.* FROM dbo.tbl_Mitglied_Abteilung_Beitrag x
  WHERE x.MitgliedID = m.MitgliedID AND x.Geloescht = 0
  ORDER BY x.MitglAbteilungID
) mab
LEFT JOIN dbo.tbl_Abteilung_Beitrag ab ON ab.BeitragID = mab.BeitragID
LEFT JOIN dbo.tbl_Abteilung a ON a.AbteilungID = ab.AbteilungID
WHERE m.Geloescht = 0
ORDER BY m.Nachname, m.Vorname
