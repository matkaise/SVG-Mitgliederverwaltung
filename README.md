# GUT Mitgliederverwaltung

Selbst gehostete Vereinsverwaltung für Mitglieder, Beiträge, SEPA-Lastschriften und Briefe.

## Funktionen

- Mitglieder mit automatischer Mitgliedsnummer, die bei neuen Mitgliedern (ohne führende Nullen) auch Mandatsreferenz ist
- Beitragsarten mit Jahressatz und Altersgrenzen
- Beitragsläufe mit Schutz vor doppeltem Einzug, SEPA-Datei `pain.008.001.08` und Zahlungsstand
- Einzel- und Serienbriefe mit Vorlagen, Druck nach DIN 5008 oder als PDF
- Jubiläen, runde Geburtstage, Ehrungen und Mitgliederstatistik
- Änderungsprotokoll mit Rückgängig
- voller Agentenzugriff über MCP, siehe [docs/AGENTEN.md](docs/AGENTEN.md)
- automatische, gesicherte Updates auf dem NAS, siehe [docs/GITHUB-UND-NAS.md](docs/GITHUB-UND-NAS.md)
- Übergabe an SPG-Verein als wiederherstellbare Sicherung, siehe [docs/SPG-KOMPATIBILITAET.md](docs/SPG-KOMPATIBILITAET.md)

## Lokal starten

```bash
corepack enable
pnpm install
pnpm build
cp .env.example .env
pnpm start
```

Danach ist die Anwendung unter `http://localhost:3000` erreichbar.

## Auf dem NAS mit Docker

```bash
cp .env.example .env
chmod 600 .env
# .env bearbeiten
docker compose pull
docker compose up -d --no-build
```

Standardadresse: `http://NAS-IP:8180`, änderbar mit `APP_PORT`. Die Daten liegen nur in `./data`.
Den Port nie ins Internet freigeben.

## Datenschutz

SPG-Sicherungen und die SQLite-Datenbank gehören nie ins Git-Repository. Hier liegen nur
Quellcode, leere Konfigurationsvorlagen und Dokumentation.
