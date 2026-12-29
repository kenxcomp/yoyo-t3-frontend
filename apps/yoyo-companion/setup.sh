#!/bin/sh
# Runs the setup program beside this file with the user's Node.
folder=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P) || exit 1

# A much older Node can't even read the program, so its version is asked with plain ES5. The program
# itself names the versions between that don't fit.
if ! node -e 'var v = process.versions.node.split("."); process.exit(+v[0] > 22 || (+v[0] === 22 && +v[1] >= 16) ? 0 : 1)' >/dev/null 2>&1; then
  echo "Yoyo needs Node 22.16 or newer. Install it, then run this command again." >&2
  exit 1
fi

exec node "$folder/companion.mjs" "$@"
