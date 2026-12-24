#!/bin/sh
# Writes the files of one commit into an empty folder, as one new commit without history and with a neutral author. Pushes nothing.
#
#   PRIVATE_WORDS=/path/to/words.txt scripts/export-public.sh COMMIT EMPTY_FOLDER
#
# PRIVATE_WORDS is a file outside of the repository with one private word per line: names, addresses, hosts, shops.
set -eu

fail() { printf '%s\n' "$1" >&2; exit 1; }
[ "$#" -eq 2 ] || fail 'Usage: PRIVATE_WORDS=FILE export-public.sh COMMIT EMPTY_FOLDER'
[ -f "${PRIVATE_WORDS:-}" ] || fail 'Set PRIVATE_WORDS to a file with one private word per line.'

repository=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
commit=$(git -C "$repository" rev-parse --verify --quiet "$1^{commit}") || fail "There is no commit $1."
words=$(cd "$(dirname "$PRIVATE_WORDS")" && pwd -P)/$(basename "$PRIVATE_WORDS")
case "$words" in "$(cd "$repository" && pwd -P)"/*) fail 'Keep the file with private words outside of the repository.' ;; esac

mkdir -p "$2"
target=$(cd "$2" && pwd -P)
[ -z "$(ls -A "$target")" ] || fail "The folder $target is not empty."
[ -z "$(git -C "$target" rev-parse --show-toplevel 2>/dev/null)" ] || fail 'The folder is inside of another repository.'

archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
git -C "$repository" archive --format=tar --output="$archive" "$commit"
tar -xf "$archive" -C "$target"
node "$(cd "$(dirname "$0")" && pwd -P)/check-public.mjs" "$target" "$words" || fail "Stopped. The files are in $target, without a commit."

# The address belongs to nobody, so GitHub shows no account. No setting, template or hook of this computer gets into the new repository.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 TZ=UTC
export GIT_AUTHOR_NAME='Home Ledger' GIT_AUTHOR_EMAIL='noreply@home-ledger.invalid'
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
git -C "$target" init --quiet --initial-branch=main --template=
git -C "$target" add --all --force
[ "$(git -C "$target" write-tree)" = "$(git -C "$repository" rev-parse "$commit^{tree}")" ] || fail 'The files differ from the commit. Stopped before the new commit.'
git -C "$target" commit --quiet --message='Home Ledger'
printf 'One commit in %s, nothing was pushed:\n' "$target"
git -C "$target" log --format='%h %an <%ae> %s'
