#!/usr/bin/env bash
# Deploys one release on the shared server (docs/deployment.md, "Automated deployment").
#
#   deploy.sh <version> < file-with-the-values
#
# The first line of the values is the Runware key. Each other line is NAME=value, for a variable of
# `passed_variables`, `passed_texts` or `passed_keys`.
#
# entrypoint.sh runs it from the tag of the release. It takes the files of that tag, backs the
# database up, migrates while the old release still serves, replaces the containers, and checks that
# the game answers. When a step fails, the release that ran before runs again.
#
# The secrets of the database, the sessions and the metrics are created here on the first deployment
# and never leave the server. A value that is not passed stays as .env holds it.
set -euo pipefail
umask 077
# When the connection drops, a write fails instead of ending the script: `finish` still runs.
trap '' PIPE

readonly version=${1:?the version to deploy, such as 1.2.3}
readonly directory=${BELTWORK_DIRECTORY:-$HOME/beltwork}
readonly source=${BELTWORK_SOURCE:-https://raw.githubusercontent.com/florian-noirbent/beltwork}/v$version/deploy
readonly domain=beltwork.nofl.uk
# The address compose.vps.yml publishes the proxy on.
readonly origin=http://172.20.0.1:8300
# They stay on the server. The scripts come from server/ of the tag.
readonly scripts=(back-up.sh maintain.sh)
readonly files=(compose.yml compose.vps.yml Caddyfile Caddyfile.vps .env.example "${scripts[@]}")
readonly passed_variables=(
  SHOP_ENABLED STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET SMTP_PORT GOOGLE_PLAY_ENABLED
)
# Names, addresses and a password: any character but those of `is_text`.
readonly passed_texts=(
  GOOGLE_CLIENT_ID
  APPLE_SIGN_IN_CLIENT_ID APPLE_SIGN_IN_TEAM_ID APPLE_SIGN_IN_KEY_ID APPLE_SIGN_IN_WEB_CLIENT_ID
  SMTP_HOST SMTP_USER SMTP_PASSWORD MAIL_FROM CONTACT_EMAIL
  LEGAL_NAME LEGAL_ADDRESS LEGAL_PHONE LEGAL_EMAIL
  LEGAL_REGISTRATION LEGAL_VAT_NUMBER LEGAL_HOST LEGAL_MEDIATOR
  GOOGLE_PLAY_PACKAGE_NAME GOOGLE_PLAY_SERVICE_ACCOUNT GOOGLE_PLAY_PUSH_ACCOUNT GOOGLE_PLAY_PUSH_AUDIENCE
)
# Private keys, passed as the base64 text of a PKCS #8 key in PEM format, without its two lines
# around and without line ends. A backslash could not be passed, so `pem_line` writes them again.
readonly passed_keys=(APPLE_SIGN_IN_PRIVATE_KEY GOOGLE_PLAY_PRIVATE_KEY)
# Seconds. A container that ends and restarts all the time would otherwise be waited for forever.
readonly start_timeout=300

log() { echo "==> $*" || true; }
fail() {
  echo "Error: $*" >&2 || true
  exit 1
}

# Whether .env can hold the value between single quotes, where Compose reads every character as it
# is. The other refused characters mean nothing there, but would in a shell or a careless edit.
is_text() {
  [[ -n $1 && $1 != *[\'\"\\\$\`]* && $1 != *[[:cntrl:]]* ]]
}

# The key as .env holds it: on one line, with \n for the line ends, 64 characters a line.
pem_line() {
  printf '%s' '-----BEGIN PRIVATE KEY-----\n'
  printf '%s' "$1" | fold -w 64 | awk '{ printf "%s\\n", $0 }'
  printf '%s' '-----END PRIVATE KEY-----'
}

# Sets NAME=value in .env: replaces the line of the variable, or adds one.
set_variable() {
  NAME=$1 VALUE=$2 awk '
    index($0, ENVIRON["NAME"] "=") == 1 { if (!done) print ENVIRON["NAME"] "=" ENVIRON["VALUE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["NAME"] "=" ENVIRON["VALUE"] }
  ' .env >.env.new
  mv .env.new .env
}

create_env() {
  cp .env.example .env.first
  mv .env.first .env
  set_variable BELTWORK_DOMAIN "$domain"
  set_variable COMPOSE_FILE compose.yml:compose.vps.yml
  set_variable COMPOSE_PROFILES bots
  set_variable POSTGRES_PASSWORD "$(openssl rand -hex 32)"
  set_variable SESSION_COOKIE_SECRET "$(openssl rand -hex 32)"
  set_variable METRICS_TOKEN "$(openssl rand -hex 32)"
}

start_stack() {
  docker compose up --detach --wait --wait-timeout "$start_timeout" --remove-orphans </dev/null || return
  # Compose does not see that the content of a mounted file changed.
  if [[ $proxy_files_changed == true ]]; then
    docker compose up --detach --wait --wait-timeout "$start_timeout" --no-deps --force-recreate proxy </dev/null
  fi
}

check_game() {
  local path
  for path in / /v1/catalog; do
    curl --fail --silent --show-error --output /dev/null --max-time 10 \
      --retry 5 --retry-delay 2 --retry-all-errors "$origin$path" || return
  done
}

# Runs on every exit. After a failure, it puts the files of the previous release back, and starts
# them when the containers may already have been replaced. Its migrations stay: every migration
# keeps the previous release working.
finish() {
  local status=$?
  trap - EXIT
  rm -rf .incoming .env.new .env.first
  if ((status != 0)) && [[ $installed == true && $has_previous == true ]]; then
    log 'The deployment failed: putting the previous release back.'
    cp .previous/.env "${files[@]/#/.previous/}" .
    if [[ $replaced == true ]]; then
      if start_stack && check_game; then
        log 'The previous release runs again.'
      else
        log 'The previous release did not start either: the game is down.'
      fi
    fi
  fi
  exit "$status"
}

# Lets the dashboards read the views of the schema `analytics` and nothing else (docs/deployment.md,
# "Statistics"). Every release runs it again: a release may add a view, and a new view has no grants.
# Metabase opens up to 15 connections for the charts of one dashboard. With JIT, 10 of them took 300 MB,
# more than the database container has, and without it 40 MB.
open_analytics() {
  local password
  password=$(sed -n 's/^ANALYTICS_DB_PASSWORD=//p' .env | tail -n 1)
  if ! [[ $password =~ ^[0-9a-f]{64}$ ]]; then
    password=$(openssl rand -hex 32)
    set_variable ANALYTICS_DB_PASSWORD "$password"
  fi
  # On the standard input, so that the password is in no list of processes.
  docker compose exec -T postgres psql --quiet --username beltwork --dbname beltwork \
    --set ON_ERROR_STOP=1 >/dev/null <<SQL
SELECT 'CREATE ROLE beltwork_analytics' WHERE NOT EXISTS (
  SELECT 1 FROM pg_roles WHERE rolname = 'beltwork_analytics'
) \\gexec
ALTER ROLE beltwork_analytics LOGIN CONNECTION LIMIT 20 PASSWORD '$password';
ALTER ROLE beltwork_analytics SET default_transaction_read_only = on;
ALTER ROLE beltwork_analytics SET statement_timeout = '30s';
ALTER ROLE beltwork_analytics SET jit = off;
ALTER ROLE beltwork_analytics SET max_parallel_workers_per_gather = 0;
GRANT USAGE ON SCHEMA analytics TO beltwork_analytics;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO beltwork_analytics;
SQL
}

cd "$directory"
exec 9>.deploy.lock
flock --nonblock 9 || fail 'another deployment is running.'

IFS= read -r runware_key || true
if [[ -n $runware_key && ! $runware_key =~ ^[A-Za-z0-9_-]+$ ]]; then
  fail 'the Runware key has characters a key does not have.'
fi
passed_values=()
while IFS= read -r line || [[ -n $line ]]; do
  name=${line%%=*}
  value=${line#*=}
  if [[ $line == *=* && " ${passed_variables[*]} " == *" $name "* ]]; then
    [[ $value =~ ^[A-Za-z0-9_-]+$ ]] || fail "the value of $name has characters it should not have."
    passed_values+=("$line")
  elif [[ $line == *=* && " ${passed_texts[*]} " == *" $name "* ]]; then
    is_text "$value" || fail "the value of $name is empty or has a quote, a backslash, a \$, a backtick or a control character."
    passed_values+=("$name='$value'")
  elif [[ $line == *=* && " ${passed_keys[*]} " == *" $name "* ]]; then
    [[ $value =~ ^[A-Za-z0-9+/]+={0,2}$ ]] || fail "the value of $name is not the base64 text of a key."
    passed_values+=("$name='$(pem_line "$value")'")
  else
    fail 'a passed line is not NAME=value of a known variable.'
  fi
done

has_previous=false  # a release was deployed here before
installed=false     # the files of the new release took the place of the old ones, unproven
replaced=false      # the containers may have been replaced
proxy_files_changed=false
trap finish EXIT

log "Downloading the files of $version"
rm -rf .incoming
mkdir .incoming
for file in "${files[@]}"; do
  path=$file
  if [[ " ${scripts[*]} " == *" $file "* ]]; then
    path=server/$file
  fi
  curl --fail --silent --show-error --location --retry 3 --output ".incoming/$file" "$source/$path"
done

if [[ -f .env ]]; then
  has_previous=true
  log 'Backing the database up'
  docker compose up --detach --wait --wait-timeout "$start_timeout" postgres </dev/null
  bash .incoming/back-up.sh
  rm -rf .previous
  mkdir .previous
  cp .env "${files[@]}" .previous/
  for file in Caddyfile Caddyfile.vps; do
    cmp --silent "$file" ".incoming/$file" || proxy_files_changed=true
  done
fi

installed=true
mv "${files[@]/#/.incoming/}" .
if [[ $has_previous == false ]]; then
  log 'First deployment: creating .env and its secrets'
  create_env
fi
set_variable BELTWORK_VERSION "$version"
if [[ -n $runware_key ]]; then
  set_variable CHAT_MODERATION_API_KEY "$runware_key"
fi
for line in "${passed_values[@]}"; do
  set_variable "${line%%=*}" "${line#*=}"
done

log 'Downloading the images'
docker compose pull --quiet </dev/null
log 'Migrating the database'
# It replaces the database container too when the release changes its settings.
replaced=true
docker compose run --rm -T bootstrap </dev/null
log 'Starting the release'
start_stack
check_game
installed=false # the release runs: nothing below may put the previous one back

# The game does not need it, so its failure undoes nothing.
open_analytics || log 'The dashboards could not get their access to the statistics.'

# Nothing else removes old images, and the disk is small. A rollback downloads its images again.
docker image prune --all --force >/dev/null || log 'The old images could not be removed.'
docker compose ps || true
log "Beltwork $version runs."
