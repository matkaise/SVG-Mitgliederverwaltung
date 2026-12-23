#!/usr/bin/env python3
"""Überträgt den Stand der Mitgliederverwaltung in eine SPG-Verein-Sicherung.

    python3 spg-export/export.py --basis GUT_alt.zip --app http://NAS:8180 --ziel ORDNER

Grundlage ist eine SPG-Sicherung (Vorlagen, Einstellungen, Altdaten). Ihre Datenbank wird in
einem SQL-Server-Container ohne Netzwerk geöffnet, auf den Stand der App gebracht, geprüft und
als neue ZIP verpackt. Die Ausgangsdatei bleibt unverändert. Ausgegeben werden nur Zählwerte und
Mitgliedsnummern. Benötigt Docker und Python 3.9 oder neuer.
"""
import argparse, base64, datetime, json, os, re, secrets, shutil, signal, subprocess, sys, tempfile, time, urllib.request, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
IMAGE = os.environ.get('SPG_SQL_IMAGE', 'mcr.microsoft.com/mssql/server:2022-latest')
TYPE_LIMIT = 30
# API-Feld: (Spalte in tbl_Mitglied, Höchstlänge)
TEXT = {
    'salutation': ('Anrede', 15), 'title': ('Titel', 35), 'firstName': ('Vorname', 100), 'lastName': ('Nachname', 100), 'gender': ('Geschlecht', 1),
    'street': ('Strasse', 100), 'postalCode': ('PLZ', 5), 'city': ('Ort', 35), 'country': ('Land', 3), 'phonePrivate': ('Telefon_Privat', 25),
    'phoneMobile': ('Handy_1', 25), 'phoneBusiness': ('Telefon_Dienstlich', 25), 'email': ('Email', 100), 'website': ('Homepage', 50),
    'exitReason': ('Kuendigung_Grund', 1), 'paymentMethod': ('Zahlart', 1), 'accountHolder': ('Zahler', 70), 'iban': ('IBAN_Nr', 34), 'bic': ('BIC_Nr', 11),
    'mandateReference': ('Sepa_Mandats_Ref', 35), 'notes': ('Bemerkungen', 100000),
}
DATES = {'birthDate': 'Geburtsdatum', 'entryDate': 'Eintritt_Datum', 'exitDate': 'Austritt_Datum', 'mandateSignedAt': 'Sepa_Datum_Mandats_Ref', 'privacyConsentAt': 'DSGVOZugestimmtAm'}
ASSIGNMENT = ['contributionType', 'annualFeeCents', 'paymentFrequency', 'departmentEntryDate']
COMPARED = [*TEXT, *DATES, *ASSIGNMENT, 'customFields']


class Abort(Exception):
    pass


def clean(value):
    return '' if value is None else str(value).strip()


class Sql:
    """SQL Server ohne Netzwerk. Dateien liegen nur im temporären Ordner."""

    def __init__(self, work):
        self.name = f'spg-export-{secrets.token_hex(4)}'
        env = {**os.environ, 'MSSQL_SA_PASSWORD': f'A1!{secrets.token_hex(16)}'}
        subprocess.run(['docker', 'run', '-d', '--rm', '--network', 'none', '--name', self.name, '-e', 'ACCEPT_EULA=Y', '-e', 'MSSQL_SA_PASSWORD', '-v', f'{work}:/austausch:ro', IMAGE], env=env, check=True, stdout=subprocess.DEVNULL)

    def wait(self):
        for _ in range(60):
            if subprocess.run(self.command('master'), input=b'SELECT 1', capture_output=True).returncode == 0:
                return
            time.sleep(1)
        raise Abort('Der SQL Server ist nicht gestartet.')

    def command(self, database):
        script = 'cat > /tmp/q.sql; SQLCMDPASSWORD="$MSSQL_SA_PASSWORD" /opt/mssql-tools18/bin/sqlcmd -C -I -b -l 5 -S 127.0.0.1 -U sa -y 0 -f 65001 -d "$0" -i /tmp/q.sql'
        return ['docker', 'exec', '-i', self.name, 'bash', '-c', script, database]

    def run(self, database, text):
        result = subprocess.run(self.command(database), input=('SET NOCOUNT ON; SET XACT_ABORT ON;\n' + text).encode(), capture_output=True)
        output = result.stdout.decode('utf-8-sig')
        if result.returncode:
            raise Abort(f'SQL-Fehler: {output.strip()[-600:]} {result.stderr.decode()[-300:]}')
        return output

    def rows(self, database, text):
        output = self.run(database, text)
        if '[' not in output:
            return []
        output = output[output.index('['):output.rindex(']') + 1]
        # sqlcmd bricht lange JSON-Ausgaben um; echte Umbrüche sind in JSON maskiert.
        return json.loads(output.replace('\r', '').replace('\n', ''))

    def restore(self, name, file):
        files = self.rows('master', f"""CREATE TABLE #f (LogicalName nvarchar(128), PhysicalName nvarchar(260), Type char(1), FileGroupName nvarchar(128), Size numeric(20,0), MaxSize numeric(20,0), FileID bigint, CreateLSN numeric(25,0), DropLSN numeric(25,0), UniqueID uniqueidentifier, ReadOnlyLSN numeric(25,0), ReadWriteLSN numeric(25,0), BackupSizeInBytes bigint, SourceBlockSize int, FileGroupID int, LogGroupGUID uniqueidentifier, DifferentialBaseLSN numeric(25,0), DifferentialBaseGUID uniqueidentifier, IsReadOnly bit, IsPresent bit, TDEThumbprint varbinary(32), SnapshotUrl nvarchar(360));
INSERT #f EXEC('RESTORE FILELISTONLY FROM DISK=N''{file}'''); SELECT LogicalName n, FileID i FROM #f FOR JSON PATH;""")
        moves = ', '.join(f"MOVE N'{f['n']}' TO N'/var/opt/mssql/data/{name}_{f['i']}'" for f in files)
        self.run('master', f"RESTORE DATABASE [{name}] FROM DISK=N'{file}' WITH {moves}")

    def close(self):
        subprocess.run(['docker', 'rm', '-f', self.name], capture_output=True)


def read_members(sql, database):
    result = {}
    for row in sql.rows(database, (HERE / 'mitglieder.sql').read_text() + '\nFOR JSON PATH, INCLUDE_NULL_VALUES;'):
        custom = {}
        for index in range(1, 11):
            value = clean(row.pop(f'Benutzerfeld_{index:02d}'))
            if value:
                custom[f'Benutzerfeld_{index:02d}'] = value
        result[clean(row['memberNumber'])] = {**row, 'customFields': custom}
    return result


def comparable(member, field):
    value = member.get(field)
    if field == 'customFields':
        return json.dumps(value or {}, sort_keys=True)
    # Zeilenumbrüche zählen nicht als Unterschied.
    return re.sub(r'\s+', ' ', clean(value))


def plan(app, base):
    """Zielzustand je Mitglied in SPG-Schreibweise. Was SPG nicht als Feld kennt, kommt in die Bemerkungen."""
    problems, moved, targets = [], [], {}
    types = {t['name']: t for t in app['types']}
    for name in types:
        if len(name) > TYPE_LIMIT:
            problems.append(f'Beitragsart „{name}“ ist länger als {TYPE_LIMIT} Zeichen')
    special = {}
    for source in app['members']:
        number, before = clean(source['memberNumber']), base.get(clean(source['memberNumber']), {})
        if not re.fullmatch(r'\d{10}', number):
            problems.append(f'Mitglied {number}: Nummer ist nicht zehnstellig')
            continue
        target = {**source, 'memberNumber': number, 'customFields': {}}
        if clean(target['country']) == 'DE':
            target['country'] = 'D'
        extra = []
        for key, value in (source.get('customFields') or {}).items():
            if re.fullmatch(r'Benutzerfeld_(0[1-9]|10)', key) and len(clean(value)) <= 40:
                if clean(value):
                    target['customFields'][key] = clean(value)
            elif clean(value):
                extra.append(f'{key}: {clean(value)}')
        if len(clean(source['exitReason'])) > 1:
            extra.append(f"Austrittsgrund: {clean(source['exitReason'])}")
            target['exitReason'] = before.get('exitReason')
        for field, label in (('functionName', 'Funktion'), ('honors', 'Ehrungen'), ('alternateAddress', 'Postanschrift')):
            if comparable(source, field) != comparable(before, field) and clean(source.get(field)):
                extra.append(f'{label}: {clean(source[field])}')
        extra += [label for field, label in (('imageConsent', 'Bildfreigabe erteilt'), ('emailConsent', 'E-Mail-Freigabe erteilt')) if source.get(field)]
        if extra:
            moved.append(number)
            notes = clean(source.get('notes'))
            target['notes'] = '\n'.join([*([notes] if notes else []), *(line for line in extra if line not in notes)])
        for field, (_, limit) in TEXT.items():
            if len(clean(target.get(field))) > limit:
                problems.append(f'Mitglied {number}: {field} ist für SPG zu lang (höchstens {limit} Zeichen)')
        if clean(source['department']) != 'Fussball':
            problems.append(f'Mitglied {number}: Abteilung gibt es in SPG nicht')
        # SPG kennt keinen abweichenden Einzelbeitrag, nur Beitragsarten.
        kind = types.get(source['contributionType'])
        if not kind:
            # Platzhalter aus Altbeständen bleiben, solange sie niemand geändert hat.
            if not before or any(comparable(source, f) != comparable(before, f) for f in ('contributionType', 'annualFeeCents')):
                problems.append(f'Mitglied {number}: Beitragsart fehlt')
        elif source['annualFeeCents'] != kind['annualFeeCents']:
            cents = source['annualFeeCents']
            name = f'Sonderbeitrag {cents // 100},{cents % 100:02d}'
            special[name] = cents
            target['contributionType'] = name
        if clean(source['paymentFrequency']) not in ('', 'j'):
            problems.append(f'Mitglied {number}: nur jährliche Zahlweise wird übertragen')
        target['paymentFrequency'] = 'j'
        targets[number] = target
    if problems:
        raise Abort('Bitte zuerst in der App korrigieren:\n- ' + '\n- '.join(problems))
    return targets, special, moved


def value(row):
    """Python-Werte als SQL-Literale."""
    if row is None:
        return 'NULL'
    if isinstance(row, (int, float)):
        return str(row)
    return "N'" + str(row).replace("'", "''") + "'"


def street_columns(street):
    match = re.match(r'^(.*?)\s*(\d+)', street)
    return {'Hausnummer': int(match[2][:9]) if match else 0, 'Strasse_Sortiert': match[1] if match else street}


def columns_for(target, fields):
    result = {}
    for field in fields:
        if field in TEXT:
            result[TEXT[field][0]] = clean(target.get(field))
        elif field in DATES:
            result[DATES[field]] = clean(target.get(field)) or None
        elif field == 'customFields':
            result.update({f'Benutzerfeld_{i:02d}': target['customFields'].get(f'Benutzerfeld_{i:02d}', '') for i in range(1, 11)})
    if 'Strasse' in result:
        result.update(street_columns(result['Strasse']))
    if 'IBAN_Nr' in result:
        result['Bankleitzahl'] = result['IBAN_Nr'][4:12] if result['IBAN_Nr'].startswith('DE') else ''
    if 'Zahlart' in result:
        result['Sepa_kz_ausfuehrung'] = '2' if result['Zahlart'] == 's' else ''
    if 'DSGVOZugestimmtAm' in result:
        result['DSGVOZugestimmt'] = 1 if result['DSGVOZugestimmtAm'] else 0
    return result


def types_sql(app, special, existing):
    by_code = {clean(t['BeitragsartID']): t for t in existing}
    wanted = [(t['code'], t['name'], t['annualFeeCents']) for t in app['types']]
    codes = [int(c) for c in [*by_code, *(w[0] for w in wanted)] if c.isdigit()]
    wanted += [(f'{max(codes) + 1 + i:02d}', name, cents) for i, (name, cents) in enumerate(sorted(special.items()))]
    lines, changed = [], 0
    for code, name, cents in wanted:
        old = by_code.get(code)
        if old and old['Beitragsart'] == name and round(old['jahr'] * 100) == cents:
            continue
        changed += 1
        if old:
            lines.append(f"UPDATE tbl_Abteilung_Beitrag SET Beitragsart={value(name)}, jahr={cents / 100:.2f} WHERE BeitragID={old['BeitragID']};")
        else:
            lines.append(f"INSERT tbl_Abteilung_Beitrag (BeitragsartID, Beitragsart, AbteilungID, monatlich, vierteljahr, halbjahr, jahr, Geloescht) VALUES ({value(code)}, {value(name)}, 'fu', 0, 0, 0, {cents / 100:.2f}, 0);")
    return lines, changed


NEW_MEMBER = """INSERT tbl_Mitglied (MitgliedID, MitgliedIDNumerisch, Zusatzadresse, Bezirk, Verteiler, Postfach, Postfach_PLZ, Postfach_Ort, Berufsgruppe, Fax, Sonstige, Briefanrede, Eintritt_Brief, Austritt_Brief, DTA_1, DTA_2, Einmalbetrag_1, Einmalbetrag_2, Zusatzbetrag, Sonstiges_1, Sonstiges_2, Anzahl_Ausweise, Anzahl_Zeitschriften, Spende, Vortrag_Vorjahr, Sollstaendige_Betraege, Gezahlte_Betraege, Mahnung, Handy_2, Gruppen_Nr, Bildname, Post_Anrede, Post_Titel, Post_Vorname, Post_Nachname, Post_Zusatzadresse, Post_Strasse, Post_PLZ, Post_Ort, Post_Land, Post_Briefanrede, Post_Sonstiges, Notiz, Nationalitaet, Geburtsort, Geloescht, LetzteAktualisierung, Post_Hausnummer, Post_Strasse_Sortiert, Extern, Email_Rechnungsversand, Kursrabatt, {columns})
VALUES ({number}, {numeric}, '', '', '', '', '', '', '', '', '', '', 0, 0, '', '', 0, 0, 0, '', '', 0, 0, 0, 0, 0, 0, 0, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 0, SYSDATETIME(), 0, '', 0, '', 0, {values});"""


def members_sql(targets, base):
    lines, new, changed = [], [], []
    for number, target in targets.items():
        before = base.get(number)
        fields = COMPARED if before is None else [f for f in COMPARED if comparable(target, f) != comparable(before, f)]
        if not fields:
            continue
        columns = columns_for(target, fields)
        # Einzeln schreiben: Die SPG-Trigger verarbeiten immer nur eine Zeile.
        if before is None:
            new.append(number)
            lines.append(NEW_MEMBER.format(number=value(number), numeric=int(number), columns=', '.join(columns), values=', '.join(map(value, columns.values()))))
        else:
            changed.append(number)
            if columns:
                lines.append(f"UPDATE tbl_Mitglied SET {', '.join(f'{c}={value(v)}' for c, v in columns.items())}, LetzteAktualisierung=SYSDATETIME() WHERE MitgliedID={value(number)};")
        if before is None or set(fields) & set(ASSIGNMENT):
            entry = clean(target.get('departmentEntryDate')) or clean(target.get('entryDate')) or None
            lines.append(f"""SET @beitrag = (SELECT MIN(BeitragID) FROM tbl_Abteilung_Beitrag WHERE Beitragsart={value(target['contributionType'])} AND Geloescht=0);
IF @beitrag IS NULL THROW 50001, 'Beitragsart fehlt', 1;
SET @zuordnung = (SELECT MIN(MitglAbteilungID) FROM tbl_Mitglied_Abteilung_Beitrag WHERE MitgliedID={value(number)} AND Geloescht=0);
IF @zuordnung IS NULL EXEC SP_MitgliedAbteilungBeitragAnfuegen {value(number)}, @beitrag, 'a', {value(entry)}, 'j', '';
ELSE UPDATE tbl_Mitglied_Abteilung_Beitrag SET BeitragID=@beitrag, Datum_Eintritt={value(entry)}, ZahlweiseID='j' WHERE MitglAbteilungID=@zuordnung;""")
    removed = sorted(set(base) - set(targets))
    lines += [f'EXEC SP_MitgliedLoeschen {value(number)};' for number in removed]
    return lines, new, changed, removed


def bookings(app, targets, ledger):
    """Neue Sollstellungen und Zahlungen. Danach entspricht jeder Kontostand den offenen Beiträgen der App."""
    balance, billed, result = {}, set(), []
    for row in ledger:
        balance[row['m']] = balance.get(row['m'], 0) + round(row['b'] * 100)
        if row['k'] == 1:
            billed.add((row['m'], row['j']))
    due = {}
    for item in sorted(app['items'], key=lambda i: i['year']):
        number = item['memberNumber']
        if number not in targets:
            continue
        # Mitglieder ohne Buchung in SPG haben kein Konto, das man abgleichen könnte.
        due.setdefault(number, 0)
        day = item['collectionDate']
        if (number, item['year']) not in billed:
            if item['status'] == 'waived':
                continue
            result.append((number, 1, -item['amountCents'], day, f"Beitrag {item['year']} {item['contributionType'] or ''}".strip()[:40]))
            balance[number] = balance.get(number, 0) - item['amountCents']
        if item['status'] in ('open', 'returned'):
            due[number] += item['amountCents']
    items = {}
    for item in app['items']:
        items.setdefault(item['memberNumber'], []).append(item)
    for number, open_cents in due.items():
        difference = -open_cents - balance.get(number, 0)
        if difference < 0:
            result.append((number, 2, difference, max(i['collectionDate'] for i in items[number] if i['status'] == 'returned' or i['status'] == 'open'), 'Rücklastschrift'))
        for item in sorted(items[number], key=lambda i: -i['year']):
            if difference <= 0:
                break
            if item['status'] not in ('paid', 'waived'):
                continue
            part = min(difference, item['amountCents'])
            text = {'waived': 'Beitrag erlassen'}.get(item['status']) or ('SEPA-Lastschrifteinzug' if item['paymentMethod'] == 's' else 'Zahlung Mitgliedsbeitrag')
            result.append((number, 2, part, item['paidAt'] or item['collectionDate'], text))
            difference -= part
        if difference > 0:
            raise Abort(f'Mitglied {number}: Kontostand lässt sich nicht zuordnen')
    result.sort(key=lambda b: (b[0], b[1], b[3]))
    return result, {number: -cents for number, cents in due.items()}


def bookings_sql(entries):
    lines = []
    for number, key, cents, day, text in entries:
        # SPG merkt sich zu jeder Buchung den Stand davor.
        lines.append(f"""SELECT @soll=Sollstellung, @zahlung=Zahlung FROM tbl_Mitglied WHERE MitgliedID={value(number)};
EXEC @rc = SP_MitgliedskontoBeitragSpeichern {value(number)}, {key}, {cents / 100:.2f}, '{day}', {value(text)}, '', 0, '', @soll, @zahlung;
IF @rc <> 0 THROW 50002, 'SPG hat eine Buchung abgelehnt', 1;""")
    return lines


def read_app(address):
    def get(path):
        call = urllib.request.Request(address.rstrip('/') + path)
        if os.environ.get('APP_LOGIN'):
            call.add_header('Authorization', 'Basic ' + base64.b64encode(os.environ['APP_LOGIN'].encode()).decode())
        with urllib.request.urlopen(call, timeout=30) as response:
            return json.load(response)
    runs = get('/api/runs')['runs']
    items = [{**item, 'collectionDate': run['collectionDate']} for run in runs for item in get(f"/api/runs/{urllib.request.quote(run['id'], safe='')}")['items']]
    return {'members': get('/api/members')['members'], 'types': get('/api/contribution-types')['contributionTypes'], 'items': items}


# Wie SPG bei eigenen Beitragsläufen: Buchungen gehören nicht ins Änderungsprotokoll der Stammdaten.
QUIET = [f'DISABLE TRIGGER {name} ON tbl_Mitglied;' for name in ('Mitglied_Trigger', 'Mitglied_TriggerAenderungsprotokoll')]
LOUD = [f'ENABLE TRIGGER {name} ON tbl_Mitglied;' for name in ('Mitglied_Trigger', 'Mitglied_TriggerAenderungsprotokoll')]
LEDGER = "SELECT RTRIM(MitgliedID) m, Buchungsschluessel k, YEAR(Belegdatum) j, Beitrag b FROM tbl_Umsaetze WHERE Geloescht=0 FOR JSON PATH;"
COUNTS = "SELECT t.name n, SUM(p.rows) r FROM sys.tables t JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id<2 GROUP BY t.name FOR JSON PATH;"
ALLOWED = {'tbl_Mitglied', 'tbl_Mitglied_Abteilung_Beitrag', 'tbl_Abteilung_Beitrag', 'tbl_Umsaetze', 'tbl_Zahlungseingaenge', 'tbl_Aenderungsprotokoll'}


def verify(sql, targets, expected_balances, removed, special, app, counts_before):
    """Liest die fertige, neu eingespielte Sicherung und vergleicht sie vollständig mit der App."""
    errors, members = [], read_members(sql, 'pruefung')
    if set(members) != set(targets):
        errors.append(f'Mitgliederbestand weicht ab: {len(members)} statt {len(targets)}')
    for number in set(members) & set(targets):
        errors += [f'{number}: {field}' for field in COMPARED if comparable(members[number], field) != comparable(targets[number], field)]
    balances = {}
    for row in sql.rows('pruefung', LEDGER):
        balances[row['m']] = balances.get(row['m'], 0) + round(row['b'] * 100)
    errors += [f'{number}: Kontostand' for number, cents in expected_balances.items() if balances.get(number, 0) != cents]
    stored = sql.rows('pruefung', 'SELECT RTRIM(MitgliedID) m, ISNULL(Gezahlte_Betraege,0)-ISNULL(Sollstaendige_Betraege,0)+ISNULL(Vortrag_Vorjahr,0) s FROM tbl_Mitglied FOR JSON PATH;')
    errors += [f"{row['m']}: gespeicherter Kontostand" for row in stored if row['m'] in expected_balances and round(row['s'] * 100) != expected_balances[row['m']]]
    after = {row['n']: row['r'] for row in sql.rows('pruefung', COUNTS)}
    if not removed:
        errors += [f'Tabelle {name} unerwartet verändert' for name, rows in counts_before.items() if name not in ALLOWED and after.get(name) != rows]
    if sql.rows('pruefung', 'SELECT name FROM sys.triggers WHERE is_disabled=1 FOR JSON PATH;'):
        errors.append('SPG-Trigger sind noch abgeschaltet')
    sql.run('pruefung', 'DBCC CHECKDB WITH NO_INFOMSGS;')
    return errors


def package(base, database_file, name, stamp, target):
    """Gleicher Aufbau wie das Original: nur Datenbank und Kopfdaten werden ersetzt."""
    with zipfile.ZipFile(base) as source, zipfile.ZipFile(target, 'x', zipfile.ZIP_DEFLATED) as out:
        info = source.read('restoreInfo.txt').decode('utf-8-sig')
        info = re.sub(r'(?m)^BackUpDate:.*?(\r?)$', rf'BackUpDate:{stamp}\1', info)
        info = re.sub(r'(?m)^BestandDBname:.*?(\r?)$', rf'BestandDBname:{name}\1', info)
        out.write(database_file, name)
        for entry in source.infolist():
            if entry.filename.lower().endswith('.bak') or entry.filename == 'restoreInfo.txt':
                continue
            out.writestr(entry, source.read(entry), zipfile.ZIP_DEFLATED)
        out.writestr('restoreInfo.txt', info)


def export(base, app, target_dir):
    if not zipfile.is_zipfile(base):
        raise Abort('Die Basis ist keine ZIP-Datei.')
    with zipfile.ZipFile(base) as archive:
        backups = [n for n in archive.namelist() if n.lower().endswith('.bak')]
        info = dict(line.split(':', 1) for line in archive.read('restoreInfo.txt').decode('utf-8-sig').splitlines() if ':' in line)
        if len(backups) != 1 or info.get('BestandDBname') != backups[0]:
            raise Abort('Die Basis ist keine vollständige SPG-Sicherung.')
        if info.get('Serverversion') != '16':
            raise Abort('Die Basis stammt nicht aus SQL Server 2022. Bitte eine aktuelle SPG-Sicherung verwenden.')
        mandant = re.sub(r'[^A-Za-z0-9_-]', '', info['MandantKZ'])
        work = Path(tempfile.mkdtemp(prefix='spg-export-'))
        sql = None
        try:
            with archive.open(backups[0]) as source, open(work / 'basis.bak', 'wb') as out:
                shutil.copyfileobj(source, out)
            # Der SQL-Server-Benutzer im Container hat eine andere Kennung und muss die Datei lesen können.
            os.chmod(work / 'basis.bak', 0o644)
            os.chmod(work, 0o711)
            sql = Sql(work)
            sql.wait()
            sql.restore('spg', '/austausch/basis.bak')
            base_members = read_members(sql, 'spg')
            counts = {row['n']: row['r'] for row in sql.rows('spg', COUNTS)}
            targets, special, moved = plan(app, base_members)
            type_lines, type_count = types_sql(app, special, sql.rows('spg', 'SELECT BeitragID, BeitragsartID, Beitragsart, CAST(jahr AS float) jahr FROM tbl_Abteilung_Beitrag WHERE Geloescht=0 FOR JSON PATH;'))
            member_lines, new, changed, removed = members_sql(targets, base_members)
            entries, balances = bookings(app, targets, sql.rows('spg', LEDGER))
            script = ['DECLARE @beitrag int, @zuordnung int, @soll datetime2, @zahlung datetime2, @rc int;', 'BEGIN TRANSACTION;', *type_lines, *member_lines, *QUIET, *bookings_sql(entries), *LOUD, 'COMMIT;']
            sql.run('spg', '\n'.join(script))
            now = datetime.datetime.now()
            name = f"spg_verein_{mandant}_{now:%Y%m%d_%H%M%S}.bak"
            sql.run('master', "BACKUP DATABASE spg TO DISK=N'/var/opt/mssql/data/neu.bak' WITH INIT, CHECKSUM, NAME=N'SPG-Export';")
            sql.restore('pruefung', '/var/opt/mssql/data/neu.bak')
            errors = verify(sql, targets, balances, removed, special, app, counts)
            if errors:
                raise Abort('Prüfung nicht bestanden, keine Datei erstellt:\n- ' + '\n- '.join(errors[:20]))
            subprocess.run(['docker', 'cp', f'{sql.name}:/var/opt/mssql/data/neu.bak', str(work / 'neu.bak')], check=True, capture_output=True)
            target_dir.mkdir(parents=True, exist_ok=True)
            target = target_dir / f'{mandant}_{now:%Y%m%d%H%M%S}.zip'
            package(base, work / 'neu.bak', name, f'{now:%Y%m%d%H%M%S}', target)
            os.chmod(target, 0o600)
            with zipfile.ZipFile(target) as result:
                if result.testzip():
                    raise Abort('Die ZIP-Datei ist beschädigt.')
            return {'datei': str(target), 'mitglieder': len(targets), 'neu': new, 'geändert': changed, 'entfernt': removed, 'beitragsarten': type_count, 'buchungen': len(entries), 'in Bemerkungen': moved}
        finally:
            if sql:
                sql.close()
            shutil.rmtree(work, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser(description='Stand der Mitgliederverwaltung in eine SPG-Sicherung übertragen')
    parser.add_argument('--basis', required=True, type=Path, help='SPG-Sicherung (ZIP) als Grundlage')
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--app', help='Adresse der Mitgliederverwaltung, z. B. http://192.168.1.10:8180')
    source.add_argument('--daten', type=Path, help='Statt der App eine JSON-Datei mit members, types und items')
    parser.add_argument('--ziel', required=True, type=Path, help='Ordner für die neue ZIP')
    options = parser.parse_args()
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit('Abgebrochen.'))
    try:
        app = read_app(options.app) if options.app else json.loads(options.daten.read_text())
        result = export(options.basis, app, options.ziel)
    except Abort as error:
        sys.exit(f'Abgebrochen: {error}')
    for key, content in result.items():
        print(f"{key}: {f'{len(content)} ({chr(44).join(content[:12])})' if isinstance(content, list) and content else 0 if isinstance(content, list) else content}")


if __name__ == '__main__':
    main()
