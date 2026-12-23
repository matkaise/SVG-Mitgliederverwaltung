# Übergabe an SPG-Verein

Es gibt keinen laufenden Abgleich. Bei einer Amtsübergabe erzeugt `spg-export/export.py` auf Abruf
eine SPG-Sicherung mit dem aktuellen Stand der App. Windows ist dafür nicht nötig.

```bash
python3 spg-export/export.py --basis GUT_alt.zip --app http://NAS-IP:8180 --ziel ORDNER
```

- `--basis`: eine SPG-Sicherung aus SQL Server 2022. Sie liefert Vorlagen, Einstellungen und Altdaten
  und bleibt unverändert. **Diese Datei dauerhaft aufbewahren.**
- Benötigt Docker, Python 3.9 oder neuer und das Image `mcr.microsoft.com/mssql/server:2022-latest`.
- Hat die App ein Kennwort, vorher die Umgebungsvariable `APP_LOGIN` auf `benutzer:kennwort` setzen.

## Was übertragen wird

- Mitglieder, Austritte, Bankdaten, Mandate, Beitragsarten und Zuordnungen
- neue Sollstellungen und Zahlungen; der Kontostand jedes Mitglieds entspricht den offenen Beiträgen
- in der App gelöschte Mitglieder werden auch in SPG gelöscht
- Abweichende Einzelbeiträge werden zu eigenen Beitragsarten („Sonderbeitrag …“).
- Funktion, Ehrungen, Postanschrift, eigene Felder, Freigaben und längere Austrittsgründe stehen in
  den Bemerkungen, weil SPG dafür kein passendes Feld hat.

Nicht übertragen werden Briefe, Protokoll und die Beitragsläufe als eigene SPG-Läufe. Ihre Buchungen
stehen in den Mitgliedskonten.

## Prüfung

Das Werkzeug spielt die neue Sicherung in eine zweite Datenbank ein und vergleicht alle Mitglieder und
Kontostände mit der App. Zusätzlich prüft es die Datenbank mit `DBCC CHECKDB` und, ob andere Tabellen
ihre Zeilenzahl behalten haben. Bei Abweichungen entsteht keine Datei.

Vor dem Einsatz die ZIP immer zuerst in einer Testinstallation von SPG wiederherstellen und einige
Mitglieder ansehen. Nie direkt über einen produktiven Bestand einspielen.
