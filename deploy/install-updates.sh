#!/usr/bin/env bash
# Als NAS-Benutzer ausführen (nicht mit sudo). Bereitet den Zeitplan für /etc/cron.d vor.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
[[ -x deploy/update.sh && $EUID -ne 0 ]]
target=/etc/cron.d/mitglieder-update
cat > .mitglieder-update.cron <<CRON
# Mitgliederverwaltung: alle 15 Minuten auf ein neues GitHub-Image prüfen
PATH=/usr/local/bin:/usr/bin:/bin
11,26,41,56 * * * * $(id -un) cd $PWD && timeout 30m deploy/update.sh > .update.log 2>&1
CRON
deploy/update.sh
if cmp -s .mitglieder-update.cron "$target"; then echo "Zeitplan aktiv: $target"; else
  echo "Einmalig ausführen:"
  echo "sudo install -o root -g root -m 644 $PWD/.mitglieder-update.cron $target"
fi
