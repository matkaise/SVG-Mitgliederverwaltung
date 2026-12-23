# GitHub- und NAS-Betrieb

## GitHub

Das Repository ist so vorbereitet, dass personenbezogene Daten nicht
eingecheckt werden. Vor dem ersten Push prüfen:

```bash
git status --short
git grep -n -I -E 'IBAN|SPG_BRIDGE_TOKEN|ADMIN_PASSWORD'
```

Die produktiven Dateien `.env`, `bridge-windows/config.json`, `data/` und
Backups sind ignoriert.

## NAS

Voraussetzungen:

- Docker Engine mit Compose
- x86-64 oder ARM64 für die Webapp
- persistenter Ordner für `./data`
- erreichbarer Windows-Rechner oder Windows-VM mit SPG/SQL Server 2014 für die
  strikte SPG-Sicherung

Start:

```bash
cp .env.example .env
chmod 600 .env
docker compose pull
docker compose up -d --no-build
docker compose ps
```

Die Weboberfläche läuft standardmäßig auf Port `8180`. Bei Bedarf kann der
Host-Port über `APP_PORT` in `.env` angepasst werden.

## Automatische Updates

Pull Requests werden getestet. Jeder Push auf `main` wird getestet, baut dann ein
Linux/AMD64-Image und veröffentlicht zwei Tags in der GitHub Container Registry:

- `ghcr.io/matkaise/svg-mitgliederverwaltung:latest`
- `ghcr.io/matkaise/svg-mitgliederverwaltung:main-<Commit>`

Einmalig auf dem NAS einrichten:

```bash
cd /home/matthias/docker/svg-mitgliederverwaltung
./deploy/install-updates.sh
```

Das Skript nennt einen `sudo`-Befehl für `/etc/cron.d/mitglieder-update`. Danach prüft
`deploy/update.sh` alle 15 Minuten auf ein neues Image. Vor einem Wechsel schreibt es eine
geprüfte Kopie der Datenbank nach `data/backups/` (die letzten 14 bleiben). Wird die neue
Version nicht gesund, startet die alte wieder und `.update-paused` hält weitere Updates an.

```bash
cat .update-status .update.log   # letztes Ergebnis
touch .update-paused             # Updates anhalten
rm .update-paused                # fortsetzen
```

`compose.yaml` und die Skripte in `deploy/` aktualisiert der Job nicht. Eine feste Version
(`main-<Commit>` statt `latest` in `compose.yaml`) schaltet automatische Updates ab.

## Datensicherung

Ein regelmäßiges NAS-Backup muss den gesamten Ordner `./data` sichern, nicht nur
`verein.sqlite`: aktuelle Daten können noch in `verein.sqlite-wal` liegen. Für eine
konsistente Dateikopie den Container vorher stoppen oder eine Datei aus
`data/backups/` verwenden.

## Zugriff im Heimnetz

- `APP_BIND` in `.env` auf die Heimnetz-Adresse des NAS setzen.
- Sind `ADMIN_USER` und `ADMIN_PASSWORD` leer, braucht die App keine Anmeldung. Dann kann jedes
  Gerät im Heimnetz alle Daten lesen und ändern. Den Port nie ins Internet freigeben.
- Aufrufe über öffentliche Domains und Änderungen von fremden Webseiten weist die App immer ab.
- `/mcp` verlangt unabhängig davon das `AGENT_TOKEN`.

## Stand aus einer SPG-Sicherung übernehmen

`node server/import-spg.mjs < auszug.json` übernimmt Mitglieder, Vereinsdaten und frühere
Beitragsläufe. In der App geänderte Mitglieder bleiben unberührt, mehrfaches Ausführen ist
unschädlich. Den Auszug nie in dieses Repo legen.
