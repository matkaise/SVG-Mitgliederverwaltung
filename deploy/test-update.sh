#!/usr/bin/env bash
# Prüft update.sh mit simuliertem Docker, ohne Registry und ohne Daten.
set -euo pipefail
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir "$work/deploy" "$work/bin"; cp "$(dirname "$0")/update.sh" "$work/deploy/"; cd "$work"
cat > bin/docker <<'MOCK'
#!/usr/bin/env bash
echo "$*" >> calls
case "$*" in
  *' --images') [[ $CASE == pinned ]] && echo ghcr.io/matkaise/svg-mitgliederverwaltung:main-1 || echo ghcr.io/matkaise/svg-mitgliederverwaltung:latest ;;
  *' ps --status running -q '*) [[ $CASE == stopped ]] || echo id ;;
  'inspect -f {{.State.Health.Status}} id') echo healthy ;;
  'inspect -f {{.Image}} id') echo old ;;
  'compose pull '*) [[ $CASE != offline ]] ;;
  'image inspect -f {{.Id}} '*) [[ $CASE == unchanged ]] && echo old || echo new ;;
  'image inspect '*) echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ;;
  'compose run '*) [[ $CASE != backup-error ]] ;;
  'compose up '*) if [[ $CASE == start-error && ! -e failed ]]; then touch failed; exit 1; fi ;;
  'image tag old '*) ;;
  *) echo "Unerwartet: $*" >&2; exit 25 ;;
esac
MOCK
chmod +x bin/docker; export PATH="$work/bin:$PATH"
run() { : > calls; CASE=$1 deploy/update.sh; }
no_start() { ! grep -q 'compose up' calls || { echo "Unerwarteter Start" >&2; exit 1; }; }
run setup; [[ ! -s calls ]]
touch compose.yaml .env
for case in stopped pinned unchanged; do run "$case"; no_start; done
for case in offline backup-error; do if run "$case"; then exit 1; fi; no_start; done
run success; [[ $(grep -nE 'compose (run|up)' calls | cut -d' ' -f2 | xargs) == 'run up' ]]; [[ ! -e .update-paused ]]
if run start-error; then exit 1; fi
grep -q 'image tag old' calls; [[ $(grep -c 'compose up' calls) == 2 && -e .update-paused ]]
run success; [[ ! -s calls ]]
echo "Update-Skript: alle Fälle bestanden"
