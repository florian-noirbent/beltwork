#!/usr/bin/env bash
# Looks after the running game (docs/deployment.md, "Watching the server"). The workflow watch.yml
# runs it every hour through entrypoint.sh, in the directory of the stack.
#
#   maintain.sh < file-with-the-values
#
# It backs the database up once a day, copies the backups to Google Drive, and looks for stopped
# services, a full disk and new errors. It prints one line for each problem, without personal data,
# and then ends with status 1.
#
# The values are NAME=value lines with the access to that folder, or nothing. They are not kept on the
# server, so whoever takes it over does not find the way to the copies.
set -euo pipefail
umask 077

readonly backup_every_minutes=$((23 * 60))
readonly copies_kept_days=30
readonly disk_limit_percent=85
readonly rclone_image=rclone/rclone:1
readonly drive_folder='Beltwork backups'
readonly drive_variables=(BACKUP_DRIVE_CLIENT_ID BACKUP_DRIVE_CLIENT_SECRET BACKUP_DRIVE_TOKEN)

problems=0
report() {
  echo "$*"
  problems=$((problems + 1))
}

exec 9>.deploy.lock
if ! flock --nonblock 9; then
  exit 0 # A deployment is running. It backs the database up and checks the game itself.
fi

while IFS= read -r line || [[ -n $line ]]; do
  name=${line%%=*}
  if [[ $line != *=* || " ${drive_variables[*]} " != *" $name "* ]]; then
    echo 'A passed line is not NAME=value of a known variable.'
    exit 1
  fi
  declare "$name=${line#*=}"
done
if [[ -n ${BACKUP_DRIVE_TOKEN:-} ]]; then
  for name in "${drive_variables[@]}"; do
    if [[ -z ${!name:-} ]]; then
      echo "$name is missing."
      exit 1
    fi
  done
fi

# The access covers the files it created itself and nothing else of the Drive (scope drive.file). One file
# at a time and no read-ahead, for the memory limit. The three calls fit in the 10 minutes of watch.yml.
rclone() {
  RCLONE_CONFIG_STORE_TYPE=drive \
    RCLONE_CONFIG_STORE_SCOPE=drive.file \
    RCLONE_CONFIG_STORE_CLIENT_ID=$BACKUP_DRIVE_CLIENT_ID \
    RCLONE_CONFIG_STORE_CLIENT_SECRET=$BACKUP_DRIVE_CLIENT_SECRET \
    RCLONE_CONFIG_STORE_TOKEN=$BACKUP_DRIVE_TOKEN \
    timeout 150 docker run --rm --memory 96m --volume "$PWD/backups:/backups:ro" \
    --env RCLONE_CONFIG_STORE_TYPE --env RCLONE_CONFIG_STORE_SCOPE \
    --env RCLONE_CONFIG_STORE_CLIENT_ID --env RCLONE_CONFIG_STORE_CLIENT_SECRET \
    --env RCLONE_CONFIG_STORE_TOKEN \
    "$rclone_image" --transfers 1 --buffer-size 0 --contimeout 10s --low-level-retries 2 --retries 2 "$@" </dev/null >/dev/null 2>&1
}

copy_backups() {
  # Never deletes the last copies: it runs only after a new one arrived.
  rclone copy /backups "store:$drive_folder" --include 'beltwork-*.dump' &&
    rclone check /backups "store:$drive_folder" --one-way --include 'beltwork-*.dump' &&
    rclone delete "store:$drive_folder" --drive-use-trash=false --include 'beltwork-*.dump' --min-age "${copies_kept_days}d"
}

newest_backup() {
  find backups -name 'beltwork-*.dump' "$@" 2>/dev/null | sort | tail -n 1
}

back_up() {
  if [[ -z $(newest_backup -mmin "-$backup_every_minutes") ]]; then
    bash back-up.sh >/dev/null 2>&1 || report 'The daily backup of the database failed.'
  fi

  if [[ -z ${BACKUP_DRIVE_TOKEN:-} ]]; then
    return # The workflow warns that the backups have no copy.
  fi
  local newest
  newest=$(newest_backup)
  if [[ -n $newest && $newest != "$(cat .last-copied-backup 2>/dev/null)" ]]; then
    if copy_backups; then
      echo "$newest" >.last-copied-backup
    else
      report 'The backups could not be copied to Google Drive.'
    fi
  fi
}

check_services() {
  local running service state
  running=$(docker compose ps --status running --services)
  for service in $(docker compose config --services); do
    if [[ $service != migrate && $service != bootstrap ]] && ! grep -qx "$service" <<<"$running"; then
      report "The service $service does not run."
    fi
  done
  while read -r service state; do
    if [[ $state == unhealthy ]]; then
      report "The service $service is unhealthy."
    fi
  done < <(docker compose ps --format '{{.Service}} {{.Health}}')
}

check_disk() {
  local used
  used=$(df --output=pcent . | tail -n 1 | tr -dc 0-9)
  if ((used >= disk_limit_percent)); then
    report "The disk is $used% full."
  fi
}

# Only the names of the messages: their other fields may hold personal data.
check_errors() {
  local since now errors
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  since=$(cat .last-error-check 2>/dev/null || echo 1h)
  errors=$(docker compose logs --no-log-prefix --since "$since" --until "$now" 2>/dev/null |
    sed -nE '/^\{"level":(50|60),/ s/.*"msg":"([^"]*)"\}$/\1/p' | sort | uniq -c | sort -rn | sed -n 1,20p)
  if [[ -n $errors ]]; then
    report "New errors in the logs, with how often they came:"$'\n'"$errors"
  fi
  echo "$now" >.last-error-check
}

back_up
check_services
check_disk
check_errors
((problems == 0))
