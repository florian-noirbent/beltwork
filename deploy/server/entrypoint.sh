#!/usr/bin/env bash
# The only command the deployment key of GitHub Actions may run on the server
# (docs/deployment.md, "Automated deployment"). It is installed there once by hand, and the line of
# the key in ~/.ssh/authorized_keys names it:
#
#   restrict,command="/home/beltwork/bin/beltwork-deploy" ssh-ed25519 AAAA... beltwork-actions
#
# The command the client asks for is the version to deploy and nothing else. The deployment itself
# is the deploy.sh of that release's tag, so it changes with the releases and this file does not.
# Whoever holds the key can therefore deploy a published release, and do nothing else.
set -euo pipefail

readonly version=${SSH_ORIGINAL_COMMAND:-}
readonly repository=${BELTWORK_SOURCE:-https://raw.githubusercontent.com/florian-noirbent/beltwork}

if ! [[ $version =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo 'Refused: the command must be the version of a release, such as 1.2.3.' >&2
  exit 2
fi

script=$(mktemp)
trap 'rm -f "$script"' EXIT
curl --fail --silent --show-error --location --retry 3 --output "$script" \
  "$repository/v$version/deploy/server/deploy.sh"

# deploy.sh reads the API keys from the standard input, which it inherits.
bash "$script" "$version"
