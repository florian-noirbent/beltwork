# Backups

How the database of the public game is backed up, where each script lives, and how to restore it. The
database is the only state that matters: the images are rebuilt from tags, and the certificates are
renewed by themselves.

## What happens every day

1. GitHub Actions starts the workflow "Watch" (`.github/workflows/watch.yml`) every hour, while the
   repository variable `WATCH_SERVER` is `true`.
2. It connects to the server over SSH with the deploy key and asks for `maintain`, one of the two things
   this key may do.
3. `maintain.sh` takes a backup when the newest one is more than 23 hours old, so once a day. It reads
   the dump back before it counts.
4. It copies the backups to a private folder of the owner's Google Drive and compares both sides.
5. It also checks the services, the disk and the logs ([`deployment.md`](deployment.md), "Watching the
   server"). When something failed, the owner gets an email every hour until it is fixed.

Every deployment of a new version takes a backup too, before it changes anything. A failed backup stops
the deployment.

A backup holds everything up to its start, so up to about a day of play is lost when the server is lost.

## Where the backups are

| Place                                      | Kept                                 | Good for                           |
| ------------------------------------------ | ------------------------------------ | ---------------------------------- |
| `~/beltwork/backups` on the server         | the last 7 files                     | undoing a bad release or a mistake |
| The folder "Beltwork backups" on the Drive | about 30 days, then deleted for good | the loss of the server             |

A file is named `beltwork-<date>T<time>Z.dump`, in UTC, such as `beltwork-20270101T221831Z.dump`. It is
a PostgreSQL dump in the custom format. It is not encrypted and holds the email addresses of the
players and the hashes of their passwords: never share it or the folder, and delete a copy you
downloaded once you are done.

Until the access to the Drive is set up (below), the backups stay on the server only, and each run of
the workflow warns about it.

## The scripts

On the server everything belongs to the user `beltwork`, in its home directory.

| In the repository             | On the server                     | What it does                                                                                                    | How it gets there               |
| ----------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `.github/workflows/watch.yml` | not there, it runs on GitHub      | Starts the maintenance every hour and emails the problems                                                       | the version on `master` runs    |
| `deploy/server/entrypoint.sh` | `~/bin/beltwork-deploy`           | The only command the deploy key may run. It takes the version of a release, or `maintain`, and refuses the rest | **by hand**, after each change  |
| `deploy/server/maintain.sh`   | `~/beltwork/maintain.sh`          | The daily backup, its copy to the Drive, and the checks of the server                                           | each deployment, from its tag   |
| `deploy/server/back-up.sh`    | `~/beltwork/back-up.sh`           | Writes one dump, reads it back, and keeps the last 7                                                            | each deployment, from its tag   |
| `deploy/server/deploy.sh`     | not kept, downloaded for each run | Deploys a release, with a backup first                                                                          | `beltwork-deploy`, from the tag |

Two small files in `~/beltwork` belong to `maintain.sh`: `.last-copied-backup` names the last backup
that reached the Drive, and `.last-error-check` holds the time up to which the logs were read.

To install `entrypoint.sh` after a change, from a clone of the repository:

```bash
ssh beltwork@<server> 'cat > ~/bin/beltwork-deploy.new && chmod 700 ~/bin/beltwork-deploy.new &&
  mv ~/bin/beltwork-deploy.new ~/bin/beltwork-deploy' < deploy/server/entrypoint.sh
```

## Setting up the access to the Drive

1. In a Google Cloud project that only Beltwork uses, turn the Google Drive API on. On the consent
   screen choose "External" and publish the app: in the status "Testing", Google ends the access after 7
   days. Create an OAuth client of the type "Desktop app" and download its JSON file. Use no client of
   another project: an access with the scope `drive.file` reaches all the files its client created.
2. Sign in once, in a clone of this repository, on a computer with a browser, `rclone`, `jq` and `gh`. The three Actions secrets
   then hold the access, which covers the files that Beltwork created and nothing else of the Drive:

   ```bash
   set -e
   client=~/Downloads/client_secret_....json
   config=$(mktemp)
   export RCLONE_DRIVE_CLIENT_ID=$(jq -r .installed.client_id "$client")
   export RCLONE_DRIVE_CLIENT_SECRET=$(jq -r .installed.client_secret "$client")
   rclone --config "$config" config create store drive scope=drive.file >/dev/null
   printf %s "$RCLONE_DRIVE_CLIENT_ID" | gh secret set BACKUP_DRIVE_CLIENT_ID
   printf %s "$RCLONE_DRIVE_CLIENT_SECRET" | gh secret set BACKUP_DRIVE_CLIENT_SECRET
   grep -q '^token = ' "$config"
   sed -n 's/^token = //p' "$config" | tr -d '\n' | gh secret set BACKUP_DRIVE_TOKEN
   rm "$config" "$client"
   ```

   Without these secrets the backups stay on the server and each run warns about it. The server does
   not keep them. The dumps are not encrypted and hold the email addresses of the players: never share
   the folder or the one above it. The first copy creates the folder: don't create it by hand, because
   the access would not see it. For the same reason, delete the old folder by hand after a change of the
   client, or when the game closes. After such a change, also delete `~/beltwork/.last-copied-backup` on
   the server, or the next copy waits for the next backup.

3. With the variable `WATCH_SERVER` set to `true`, start the workflow "Watch" by hand. It must be green, and the folder must hold a file. Then test that
   file (below).

## Making a backup by hand

Before a risky change, on the server:

```bash
cd ~/beltwork && bash back-up.sh
```

It counts among the 7 files, so copy it elsewhere to keep it longer. On a host without these scripts:

```bash
docker compose exec -T postgres pg_dump --username beltwork --format custom --no-privileges beltwork \
  > "beltwork-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

There, take one before every release and at least daily from `cron`, copy each file to
another machine or an object store, and keep several days of them.

## Testing a backup

A backup that was never restored is not known to be one. Once a month, and after a change of these
scripts, download the newest file from the Drive and restore it into a throwaway database on your own
computer. It has no network, and the public game is not touched:

```bash
docker run --detach --name beltwork-restore-test --network none \
  --env POSTGRES_HOST_AUTH_METHOD=trust --env POSTGRES_USER=beltwork --env POSTGRES_DB=beltwork \
  postgres:19-alpine
until docker exec beltwork-restore-test pg_isready --quiet --host 127.0.0.1 --username beltwork; do sleep 1; done
docker exec --interactive beltwork-restore-test pg_restore --no-privileges --username beltwork \
  --dbname beltwork --exit-on-error < beltwork-20270101T000000Z.dump
docker exec beltwork-restore-test psql --username beltwork --dbname beltwork --command \
  'SELECT (SELECT count(*) FROM stations) AS stations, (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations'
docker rm --force --volumes beltwork-restore-test
```

The counts must be close to those of the running game.

## Restoring the game

Everything players did since the backup is lost. On the server:

1. Copy the file to restore into `~/beltwork`, from `~/beltwork/backups` or from the Drive.
2. If the database still answers, take one more backup (`bash back-up.sh`). Do it after the copy, because
   it deletes the oldest of the 7 files.
3. In `~/beltwork`, stop everything that writes, restore, and start again:

```bash
docker compose stop proxy api worker bots
docker compose exec -T postgres pg_restore --no-privileges --file - \
  < beltwork-20270101T000000Z.dump > restore.sql &&
docker compose exec -T postgres psql --quiet --username beltwork --dbname beltwork \
  --set ON_ERROR_STOP=1 --single-transaction \
  --command 'DROP SCHEMA IF EXISTS analytics, drizzle, public CASCADE' \
  --command 'CREATE SCHEMA public AUTHORIZATION pg_database_owner' --file - < restore.sql &&
rm restore.sql &&
docker compose up --detach --wait
```

It empties the database first, the migration journal (`drizzle.__drizzle_migrations`) included,
because a table or view that a later migration added would stop the restore or the next migration.
`pg_restore --clean` only drops what the dump holds. `--single-transaction` leaves the database as it
was if the restore fails. `--no-privileges` leaves out the grants of the user of the dashboards, whom
another server does not have; the next deployment gives them again ([`deployment.md`](deployment.md), "Statistics"). Run it with the `BELTWORK_VERSION` the backup was taken with, or a later
one: `up` then applies the migrations that are missing.

### On a new server

1. Set the repository variable `WATCH_SERVER` to `false`. Otherwise the hourly run copies a backup of the
   new, empty database to the Drive, and deletes the copies older than 30 days, which may be the last
   good ones.
2. Download the newest file dated before the loss from the Drive, and keep it until the end.
3. Set the new server up and deploy the release ([`deployment.md`](deployment.md), "Automated
   deployment"): the deploy key and its command, and the address and host key in both workflows.
4. Restore the file as above.
5. Check the game, then set `WATCH_SERVER` to `true` again.

The `.env` of the server is in
no backup: the first deployment creates new secrets, so players have to log in again. Values that were
written by hand in `.env` have to be written again.

## When an email says that something failed

| Message                                          | What to do                                                                                                                                            |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| The daily backup of the database failed.         | On the server, run `cd ~/beltwork && bash back-up.sh` and read its error. Often the disk is full or `postgres` does not run.                          |
| The backups could not be copied to Google Drive. | The backup itself is on the server. Check the free space of the Drive, and that the access was not removed in the Google account. Else sign in again. |
| The maintenance on the server reported: ssh: …   | GitHub could not reach the server, or the server refused the deploy key.                                                                              |
| The watch itself failed or took too long.        | Open the run that the email links: a step failed, or the maintenance took more than 10 minutes.                                                       |

No email is not a proof: GitHub turns the hourly schedule off after 60 days without a change of the
repository. The monthly test shows it.
