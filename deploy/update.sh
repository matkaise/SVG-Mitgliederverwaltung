#!/usr/bin/env bash
# Prüft auf ein neues GitHub-Image, sichert die Datenbank und wechselt die Version.
# Läuft als NAS-Benutzer mit Docker-Zugriff. Bei einem Fehler: zurück zur alten Version.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
exec 9>.update.lock
flock -n 9 || exit 0

service=vereinsverwaltung
image=ghcr.io/matkaise/svg-mitgliederverwaltung:latest
compose=(docker compose)

status() {
  printf '%s %s\n' "$(date -Iseconds)" "$*" > .update-status.tmp
  mv .update-status.tmp .update-status
  cat .update-status
}
skip() { status "$@"; exit 0; }
step=Konfiguration
trap 'status "Fehler bei $step. Details im Update-Protokoll."; exit 1' ERR

[[ -f compose.yaml && -f .env ]] || skip "Warte auf Erstinstallation."
[[ ! -e .update-paused ]] || { echo "Updates pausiert (.update-paused)."; exit 0; }
"${compose[@]}" config --images | grep -Fxq "$image" || skip "Feste Version eingetragen. Keine automatischen Updates."
id=$("${compose[@]}" ps --status running -q "$service")
[[ -n $id ]] || skip "Der Dienst läuft nicht. Kein automatischer Start."
[[ $(docker inspect -f '{{.State.Health.Status}}' "$id") == healthy ]] || skip "Der Dienst ist noch nicht gesund."
previous=$(docker inspect -f '{{.Image}}' "$id")

step=Image-Download
"${compose[@]}" pull --quiet "$service"
new=$(docker image inspect -f '{{.Id}}' "$image")
revision=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
[[ $revision =~ ^[0-9a-f]{40}$ ]] || { status "Image ohne gültige Version. Kein Update."; exit 1; }
[[ $new != "$previous" ]] || skip "Aktuell: $revision"

step=Datensicherung
# Mit dem neuen Image sichern: Es kennt das Skript in jedem Fall, die alte Version evtl. nicht.
"${compose[@]}" run --rm --no-deps --pull never -T "$service" node --no-warnings server/backup.mjs

step=Start
up=("${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 120 "$service")
if "${up[@]}"; then skip "Erfolgreich aktualisiert: $revision"; fi

# Migrationen sind additiv, deshalb läuft das alte Image mit derselben Datenbank weiter.
touch .update-paused
step="Rückkehr zur alten Version"
docker image tag "$previous" "$image"
"${up[@]}"
status "Update auf $revision fehlgeschlagen, alte Version läuft wieder. Updates pausiert."
exit 1
