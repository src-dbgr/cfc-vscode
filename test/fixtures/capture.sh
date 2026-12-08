#!/usr/bin/env bash
# Captures the outputs of a real cfc that the JSON tests parse (test/fixtures/cfc).
#
#   test/fixtures/capture.sh [path/to/cfc]          (default: cfc on the PATH)
#   test/fixtures/capture.sh --next path/to/cfc     only the fixtures of the abilities that came
#                                                       after cfc 0.6.0, from a cfc that has them
#   test/fixtures/capture.sh --changes path/to/cfc  only the fixtures of the changed files and of
#                                                       the budget of tokens (cfc 0.8.0); needs git
#   test/fixtures/capture.sh --keep path/to/cfc     only the fixtures of a run that keeps to its
#                                                       project (cfc 0.9.0); needs symbolic links
#                                                       and mkfifo, so not Windows
#
# The fixtures of the first form are those of cfc 0.6.0 and stay that: the first version of the
# schema, and the version.json of a cfc the extension refuses as too old. The second form adds what a
# later cfc writes on top (directories in the list of files, the skip reason "ignored") and touches
# none of the others; so does the third
# (the changes git tells, the files that fit a budget, and the failures of the two), and the fourth
# (what a run that keeps to its project leaves aside, and what it refuses).
#
# Every file is what cfc wrote, byte for byte, with one substitution: the temporary directory the
# sample project lived in is replaced by /work, so that the fixtures do not depend on the machine.
# The header of a document carries the time of the run; it is pinned with --timestamp.
set -euo pipefail

NEXT=false
CHANGES=false
if [ "${1:-}" = "--next" ]; then NEXT=true; shift; fi
if [ "${1:-}" = "--changes" ]; then CHANGES=true; shift; fi
KEEP=false
if [ "${1:-}" = "--keep" ]; then KEEP=true; shift; fi
CFC="${1:-cfc}"
OUT="$(cd "$(dirname "$0")/cfc" && pwd)"
WORK="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$WORK"' EXIT

P="$WORK/project"
mkdir -p "$P/src/sub" "$P/docs"
printf 'fn main() {}\n' > "$P/src/main.rs"
printf 'alpha\n' > "$P/src/sub/a.txt"
printf '# Guide\n' > "$P/docs/guide.md"
printf '*.log\n' > "$P/.gitignore"
printf 'ignored\n' > "$P/debug.log"
printf '\x89PNG\r\n\x1a\n\x00\x00\x00\x00' > "$P/logo.png"
printf '\xff\xfe\xfd' > "$WORK/not-utf8.txt"
head -c 4096 /dev/zero | tr '\0' 'x' > "$P/big.txt"

# save <name> <stream: 1|2> <command...>: keeps one stream of the command, whatever its exit code.
save() {
  local name="$1" stream="$2"; shift 2
  local code=0
  if [ "$stream" = 1 ]; then "$@" 2>/dev/null > "$OUT/$name.raw" || code=$?
  else "$@" 2> "$OUT/$name.raw" >/dev/null || code=$?; fi
  sed "s|$WORK|/work|g" "$OUT/$name.raw" > "$OUT/$name"
  rm "$OUT/$name.raw"
  echo "$name (exit $code)"
}

T=(--timestamp 2026-01-01T00:00:00Z)

if $NEXT; then
  "$CFC" version --json | grep -q '"directories_in_files"' || { echo "$CFC does not take directories in its list of files" >&2; exit 1; }
  printf '*.log\ntarget/\n' > "$P/.gitignore"
  mkdir -p "$P/target/debug" "$P/.git"
  printf 'build output\n' > "$P/target/debug/out.txt"
  printf 'ref: refs/heads/main\n' > "$P/.git/HEAD"
  save next-version.json 1 "$CFC" version --json
  # Named: a directory, a file, a directory an ignore file names, and the data of the repository.
  save next-plan-directories.json 1 bash -c 'printf "src\0docs/guide.md\0target\0.git\0" | "$0" plan "$1" --json --tree=selection --files-from - --null' "$CFC" "$P"
  # Nothing but what the scan does not list: a document without the content of any file.
  save next-concat-ignored.json 1 bash -c 'printf "target\0" | "$0" concat "$1" --json --no-tree --files-from - --null --timestamp 2026-01-01T00:00:00Z' "$CFC" "$P"
  # A project in a repository whose ignore file hides everything below it: nothing to embed, and the reason.
  mkdir -p "$WORK/above/.git" "$WORK/above/inner/src"
  printf 'ref: refs/heads/main\n' > "$WORK/above/.git/HEAD"
  printf '*\n' > "$WORK/above/.gitignore"
  printf 'fn main() {}\n' > "$WORK/above/inner/src/main.rs"
  save next-plan-ignored-from-above.json 1 "$CFC" plan "$WORK/above/inner" --json
  save next-concat-ignored-from-above.json 1 "$CFC" concat "$WORK/above/inner" --json --no-tree "${T[@]}"
  exit 0
fi

if $CHANGES; then
  for feature in changed token_budget; do
    "$CFC" version --json | grep -q "\"$feature\"" || { echo "$CFC lacks the feature $feature" >&2; exit 1; }
  done
  save changes-version.json 1 "$CFC" version --json
  # A budget, in a project without a repository: the smallest files fit, the others are over it.
  save budget-concat.json 1 "$CFC" concat "$P" --json --token-budget 150 "${T[@]}"
  save budget-plan.json 1 "$CFC" plan "$P" --json --token-budget 150 "${T[@]}"
  save progress-budget.ndjson 2 "$CFC" concat "$P" --json --progress --token-budget 150 "${T[@]}"
  save error-token-budget-too-small.json 1 "$CFC" concat "$P" --json --token-budget 5 "${T[@]}"
  save error-git.json 1 "$CFC" concat "$P" --json --changed
  # A repository with one commit, and then one change of every kind.
  git -C "$P" init -q -b main
  git -C "$P" -c user.name=capture -c user.email=capture@example.com add .
  git -C "$P" -c user.name=capture -c user.email=capture@example.com commit -q -m "the first commit"
  printf 'fn main() { println!("changed"); }\n' > "$P/src/main.rs"
  git -C "$P" mv src/sub/a.txt src/sub/b.txt
  rm "$P/docs/guide.md"
  printf 'new\n' > "$P/src/new.rs"
  printf 'added\n' > "$P/src/added.rs"
  git -C "$P" add src/added.rs
  save changed-concat.json 1 "$CFC" concat "$P" --json --changed --diff --tokens "${T[@]}"
  save changed-plan.json 1 "$CFC" plan "$P" --json --changed --since main
  save error-invalid-revision.json 1 "$CFC" concat "$P" --json --changed --since no-such-branch
  exit 0
fi

if $KEEP; then
  "$CFC" version --json | grep -q '"keep_to_project"' || { echo "$CFC lacks the feature keep_to_project" >&2; exit 1; }
  K=(--keep-to-project)
  # What a project somebody else made may hold: links that lead out of it (to a file, to a directory, and one
  # in the place of a document of an earlier run), a link that stays inside, a pipe, and the data of a repository.
  mkdir -p "$WORK/elsewhere" "$P/.git"
  printf 'not of the project\n' > "$WORK/elsewhere/secret.txt"
  printf 'ref: refs/heads/main\n' > "$P/.git/HEAD"
  ln -s ../elsewhere/secret.txt "$P/notes.txt"
  ln -s ../elsewhere "$P/shared"
  ln -s ../elsewhere/context.txt "$P/context.txt"
  ln -s src/main.rs "$P/inside.rs"
  mkfifo "$P/pipe"
  save keep-version.json 1 "$CFC" version --json
  save keep-concat.json 1 "$CFC" concat "$P" --json "${K[@]}" "${T[@]}"
  save keep-plan.json 1 "$CFC" plan "$P" --json "${K[@]}"
  # Named, the data of a repository is left aside and the run goes on; a link out of the project and a pipe end it.
  save keep-concat-vcs.json 1 bash -c 'printf ".git/HEAD\0src\0" | "$0" concat "$1" --json --keep-to-project --no-tree --files-from - --null --timestamp 2026-01-01T00:00:00Z' "$CFC" "$P"
  save error-keep-link.json 1 bash -c 'printf "notes.txt\0" | "$0" concat "$1" --json --keep-to-project --files-from - --null' "$CFC" "$P"
  save error-keep-special-file.json 1 bash -c 'printf "pipe\0" | "$0" concat "$1" --json --keep-to-project --files-from - --null' "$CFC" "$P"
  # The document is not written through a link of the project that leads out of it.
  save error-keep-output.json 1 "$CFC" concat "$P" --json "${K[@]}" -o "$P/context.txt"
  [ ! -e "$WORK/elsewhere/context.txt" ] || { echo "the document was written through the link" >&2; exit 1; }
  exit 0
fi

save version.json 1 "$CFC" version --json
save concat-file.json 1 "$CFC" concat "$P" --json --tokens "${T[@]}" -o "$WORK/context.txt"
save concat-document.json 1 "$CFC" concat "$P" --json --tokens --include-document --format markdown --no-tree "${T[@]}"
# An output file in the project that is already there is left out of the document, with a warning.
printf 'the document of an earlier run\n' > "$P/context.txt"
save concat-warning.json 1 "$CFC" concat "$P" --json "${T[@]}" -o "$P/context.txt"
save progress-warning.ndjson 2 "$CFC" concat "$P" --json --progress "${T[@]}" -o "$P/context.txt"
rm -f "$P/context.txt"
# A selection: a binary file, a file that is not there, one beyond --max-file-size, and one that is embedded.
save concat-skipped.json 1 bash -c 'printf "logo.png\0missing.txt\0big.txt\0src/main.rs\0" | "$0" concat "$1" --json --files-from - --null --max-file-size 1K --timestamp 2026-01-01T00:00:00Z' "$CFC" "$P"
save plan.json 1 "$CFC" plan "$P" --json

save error-usage.json 1 "$CFC" concat "$P" --json --no-such-option
save error-invalid-pattern.json 1 "$CFC" concat "$P" --json --ignore '['
save error-outside-project.json 1 "$CFC" concat "$P" --json --file ../elsewhere.txt
save error-not-a-file.json 1 "$CFC" concat "$P" --json --file src
save error-output-too-large.json 1 "$CFC" concat "$P" --json --max-output 10
save error-io.json 1 "$CFC" concat "$WORK/no-such-directory" --json
save error-write.json 1 "$CFC" concat "$P" --json -o "$WORK/no-such-directory/context.txt"
save error-invalid-utf8.json 1 "$CFC" tokens "$WORK/not-utf8.txt" --json

save progress-concat.ndjson 2 "$CFC" concat "$P" --json --progress "${T[@]}"
save progress-error.ndjson 2 "$CFC" concat "$P" --json --progress --max-output 10

# A run that is interrupted: a project large enough to still be running when the signal comes.
L="$WORK/large"
mkdir -p "$L"
for d in $(seq 1 40); do
  mkdir -p "$L/d$d"
  for f in $(seq 1 250); do head -c 2048 /dev/zero | tr '\0' 'y' > "$L/d$d/f$f.txt"; done
done
interrupted() {
  "$CFC" concat "$L" --json --progress --tokens -o "$WORK/large.txt" > "$OUT/error-cancelled.json.raw" 2> "$OUT/progress-cancelled.ndjson.raw" &
  local pid=$!
  sleep 0.15
  kill -INT "$pid"
  local code=0
  wait "$pid" || code=$?
  echo "error-cancelled.json, progress-cancelled.ndjson (exit $code)"
  [ "$code" = 130 ] || { echo "the run was not interrupted in time (exit $code); run again" >&2; exit 1; }
}
interrupted
sed "s|$WORK|/work|g" "$OUT/error-cancelled.json.raw" > "$OUT/error-cancelled.json"
# The progress of 10000 files is not needed: the scan events, the first file events and the end.
sed "s|$WORK|/work|g" "$OUT/progress-cancelled.ndjson.raw" | awk '/"event":"file"/ { if (++files > 3) next } /"event":"scan"/ { if (++scans > 3) next } { print }' > "$OUT/progress-cancelled.ndjson"
rm "$OUT"/*.raw
ls "$WORK" | grep -c '\.tmp$' | sed 's/^/temporary files left: /'
