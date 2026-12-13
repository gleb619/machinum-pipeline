#!/usr/bin/env bash
# Safe sequential merge: rebase worktree branch onto base branch, run guardrails,
# ff-merge from the main checkout, then remove worktree and branch.
# Any failure is loud and leaves the worktree intact.
#
# Usage: scripts/merge-worktree.sh [--wait[=SECONDS]] [--no-guardrails] <worktree-path> <branch>
#
# --wait[=SECONDS]: poll when main checkout has tracked changes (default 120s; exits with MAIN_BUSY).
# --no-guardrails:  skip pre-merge guardrail commands after rebase.
# Env:
#   AT_BASE_BRANCH       base branch override (else origin/HEAD, main, master, or main checkout HEAD)
#   AT_MERGE_GUARDRAILS  semicolon-separated guardrail commands run in the rebased worktree
#                        (default when package.json + node_modules exist:
#                         pnpm exec biome ci .; pnpm lint:size; pnpm build:heavy; pnpm typecheck;
#                         pnpm test:heavy)
#                        build:heavy/test:heavy share the scripts/heavy-run.sh lock (HEAVY_SLOTS,
#                        /tmp/heavy-tests), so concurrent merges queue instead of stacking.
# Signals: MERGE_RETRY (base advanced during the gate; rebasing) and MERGE_RACE (retry budget spent).
set -euo pipefail

WAIT_SECS=""
NO_GUARDRAILS=""
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --wait)
      if [[ $# -ge 2 && "$2" =~ ^[0-9]+$ ]]; then
        WAIT_SECS="$2"
        shift 2
      else
        WAIT_SECS=120
        shift
      fi
      ;;
    --wait=*)
      WAIT_SECS="${1#--wait=}"
      if [[ ! "$WAIT_SECS" =~ ^[0-9]+$ ]]; then
        echo "merge-worktree: --wait expects an integer number of seconds, got: $WAIT_SECS" >&2
        exit 1
      fi
      shift
      ;;
    --no-guardrails)
      NO_GUARDRAILS=1
      shift
      ;;
    -h | --help)
      sed -n '2,17p' "$0"
      exit 0
      ;;
    --)
      shift
      POSITIONAL+=("$@")
      break
      ;;
    -*)
      echo "merge-worktree: unknown option: $1" >&2
      exit 1
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

if [[ ${#POSITIONAL[@]} -ne 2 ]]; then
  echo "USAGE: $0 [--wait[=SECONDS]] [--no-guardrails] <worktree-path> <branch>"
  exit 1
fi

if [[ ! -d "${POSITIONAL[0]}" ]]; then
  echo "WORKTREE_NOT_FOUND: ${POSITIONAL[0]}"
  exit 1
fi

WORKTREE="$(cd "${POSITIONAL[0]}" && pwd)"
BRANCH="${POSITIONAL[1]}"

cd "$WORKTREE"
COMMON_DIR="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
MAIN_ROOT="$(dirname "$COMMON_DIR")"

if [[ "$WORKTREE" == "$MAIN_ROOT" ]]; then
  echo "ERROR: worktree path ($WORKTREE) is the main checkout" >&2
  exit 1
fi

detect_base_branch() {
  if [[ -n "${AT_BASE_BRANCH:-}" ]]; then
    printf '%s' "$AT_BASE_BRANCH"
    return 0
  fi
  local origin=""
  origin="$(git -C "$MAIN_ROOT" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || true)"
  origin="${origin#origin/}"
  if [[ -n "$origin" ]]; then
    printf '%s' "$origin"
    return 0
  fi
  local candidate
  for candidate in main master; do
    if git -C "$MAIN_ROOT" rev-parse --verify --quiet "refs/heads/$candidate" >/dev/null 2>&1; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  local head_branch=""
  head_branch="$(git -C "$MAIN_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  if [[ -n "$head_branch" && "$head_branch" != "HEAD" ]]; then
    printf '%s' "$head_branch"
    return 0
  fi
  printf 'main'
}

BASE_BRANCH="$(detect_base_branch)"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "DIRTY_WORKTREE"
  exit 1
fi

# `at compose` checkpoints with a `wip(<branch>): checkpoint before rebase onto main` subject.
# That subject must not reach the base branch, so rewrite the branch HEAD to a conventional one
# (`chore(<task>): compose work from <branch>`). Any other subject stays untouched. Runs before
# the board amend below, so that amend keeps the new subject.
rewrite_checkpoint_subject() {
  local branch="$1" subject task
  subject="$(git log -1 --format=%s)"
  if [[ "$subject" != "wip(${branch}): checkpoint before rebase onto main" ]]; then
    return 0
  fi
  task="${branch##*/}"
  git commit -q --amend --allow-empty -m "chore(${task}): compose work from ${branch}"
}

rebase_onto_base() {
  local base="$1" steps=0 unmerged
  if git rebase "$base"; then
    return 0
  fi
  # A stale branch edit to docs/kanban.md must not block the rebase: main's copy wins (--ours during rebase).
  while (( steps < 50 )); do
    unmerged="$(git diff --name-only --diff-filter=U || true)"
    if [[ -z "$unmerged" || "$unmerged" != "docs/kanban.md" ]]; then
      break
    fi
    git checkout --ours -- docs/kanban.md
    git add -- docs/kanban.md
    if GIT_EDITOR=true git rebase --continue; then
      return 0
    fi
    steps=$((steps + 1))
  done
  git rebase --abort >/dev/null 2>&1 || true
  return 1
}

# Untracked files never block a fast-forward merge; only tracked modifications do.
# The board is exempt: the branch's copy is reset to the base version in the loop below,
# so the merge never touches it and main-side row flips survive. Plan files are exempt:
# each holds one row's goal and verdict, and an uncommitted note must not stall every
# other row's merge.
main_dirty() {
  [[ -n "$(git -C "$MAIN_ROOT" status --porcelain --untracked-files=no -- ':!docs/kanban.md' ':!docs/plans/**')" ]]
}

# Name the failing tests before the tail: the vitest reporter writes one `FAIL <file> > <test>`
# line per failure, and turbo's summary adds `Failed: <pkg>#<task>`. Both already sit in the log
# above the summary line that the tail otherwise buries. Turbo may prefix interleaved lines with
# `<pkg>:<task>: `, so the match is not anchored to the line start.
report_failing_tests() {
  local log="$1" matches
  matches="$(
    grep -E '(^|[[:space:]])FAIL[[:space:]]{2,}.*\.(test|spec)\.[cm]?[jt]sx?' "$log" || true
    grep -E '(^|[[:space:]])Failed:[[:space:]]+[^[:space:]]+#' "$log" || true
  )"
  if [[ -z "$matches" ]]; then
    return 0
  fi
  echo "[guard] failing tests:"
  printf '%s\n' "$matches"
}

# Run one guardrail command, capturing output; on failure, name the failing tests and tail
# the last 40 lines. A vitest command that exits 1 with a fully green suite is the known
# vitest-worker RPC flake — retry it once before failing the merge.
run_guard() {
  local cmd="$1" log rc=0
  log=$(mktemp)
  eval "$cmd" >"$log" 2>&1 || rc=$?
  if [[ $rc -ne 0 && ( "$cmd" == *"vitest run"* || "$cmd" == *"pnpm test"* ) ]] \
    && grep -Eq "Tests +[0-9]+ passed" "$log" && ! grep -Eq "Tests +[0-9]+ failed" "$log"; then
    echo "[guard] vitest exited 1 with a fully green suite (known RPC flake) — retrying once"
    rc=0
    eval "$cmd" >"$log" 2>&1 || rc=$?
  fi
  if [[ $rc -ne 0 ]]; then
    report_failing_tests "$log"
  fi
  tail -n 40 "$log"
  rm -f "$log"
  return "$rc"
}

# A reused worktree keeps its Vite transform cache across a rebase, so the suite can run
# against a transform of the old code. Drop it (worktree only) before the guardrails run.
drop_vite_cache() {
  local dropped=() dir
  for dir in node_modules/.vite node_modules/.vite-temp packages/*/node_modules/.vite; do
    if [[ -d "$dir" ]]; then
      rm -rf "$dir"
      dropped+=("$dir")
    fi
  done
  if [[ ${#dropped[@]} -gt 0 ]]; then
    echo "[cache] dropped stale Vite transform caches: ${dropped[*]}"
  fi
}

if [[ -z "$NO_GUARDRAILS" ]]; then
  if [[ -n "${AT_MERGE_GUARDRAILS:-}" ]]; then
    IFS=';' read -r -a GUARDRAIL_CMDS <<< "$AT_MERGE_GUARDRAILS"
  elif [[ -f package.json && -d node_modules ]]; then
    GUARDRAIL_CMDS=("pnpm exec biome ci ." "pnpm lint:size" "pnpm build:heavy" "pnpm typecheck" "pnpm test:heavy")
  else
    GUARDRAIL_CMDS=()
    echo "[guard] no package.json/node_modules in the worktree — guardrails skipped"
  fi
fi

# Another merge can land on the base while the guardrails run (5-10 min). Rebase onto the
# moved base and re-gate instead of failing the fast-forward, at most MAX_RACE_RETRIES times.
MAX_RACE_RETRIES=2
race_retries=0

retry_or_report_race() {
  local moved_from="$1" moved_to="$2" phase="$3"
  if (( race_retries >= MAX_RACE_RETRIES )); then
    echo "MERGE_RACE: $BASE_BRANCH advanced $phase ($moved_from -> $moved_to) after $race_retries retries"
    exit 1
  fi
  race_retries=$((race_retries + 1))
  echo "MERGE_RETRY: $BASE_BRANCH advanced $phase ($moved_from -> $moved_to); retry $race_retries/$MAX_RACE_RETRIES"
}

while true; do
  if ! rebase_onto_base "$BASE_BRANCH"; then
    echo "REBASE_CONFLICT"
    exit 1
  fi
  BASE_HEAD="$(git -C "$MAIN_ROOT" rev-parse --verify "${BASE_BRANCH}^{commit}")"

  rewrite_checkpoint_subject "$BRANCH"

  # The board never rides the merge: reset the worktree copy to the base version so main-side
  # row flips (claims, status changes) survive the ff-merge. Amend so the tree stays clean.
  if [[ -f docs/kanban.md ]] && git ls-files --error-unmatch docs/kanban.md >/dev/null 2>&1; then
    git checkout "$BASE_BRANCH" -- docs/kanban.md
    if [[ -n "$(git status --porcelain -- docs/kanban.md)" ]]; then
      git commit -q --amend --no-edit --allow-empty
    fi
  fi

  MAIN_HEAD="$(git -C "$MAIN_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  if [[ "$MAIN_HEAD" != "$BASE_BRANCH" ]]; then
    echo "MAIN_NOT_ON_${BASE_BRANCH}"
    exit 1
  fi

  if [[ -n "$WAIT_SECS" ]]; then
    deadline=$(( $(date +%s) + WAIT_SECS ))
    while main_dirty; do
      if (( $(date +%s) >= deadline )); then
        echo "MAIN_BUSY"
        exit 1
      fi
      sleep 2
    done
  elif main_dirty; then
    echo "MAIN_DIRTY"
    exit 1
  fi

  if [[ -z "$NO_GUARDRAILS" ]]; then
    drop_vite_cache
    for cmd in ${GUARDRAIL_CMDS[@]+"${GUARDRAIL_CMDS[@]}"}; do
      if [[ -z "$cmd" ]]; then continue; fi
      echo "[guard] $cmd"
      if ! run_guard "$cmd"; then
        echo "GUARDRAIL_FAIL: $cmd"
        exit 1
      fi
    done
  fi

  CURRENT_BASE_HEAD="$(git -C "$MAIN_ROOT" rev-parse --verify "${BASE_BRANCH}^{commit}")"
  if [[ "$CURRENT_BASE_HEAD" != "$BASE_HEAD" ]]; then
    retry_or_report_race "$BASE_HEAD" "$CURRENT_BASE_HEAD" "during guardrails"
    continue
  fi

  if git -C "$MAIN_ROOT" merge --ff-only "$BRANCH"; then
    break
  fi

  # The base can still advance between the check above and the merge; re-check to tell a
  # lost race from a real merge failure.
  CURRENT_BASE_HEAD="$(git -C "$MAIN_ROOT" rev-parse --verify "${BASE_BRANCH}^{commit}")"
  if [[ "$CURRENT_BASE_HEAD" != "$BASE_HEAD" ]]; then
    retry_or_report_race "$BASE_HEAD" "$CURRENT_BASE_HEAD" "before the fast-forward"
    continue
  fi
  echo "MERGE_FAIL"
  exit 1
done

cd "$MAIN_ROOT"
cleanup_note=""
if ! git worktree remove "$WORKTREE"; then
  cleanup_note="worktree remove failed"
elif ! git branch -d "$BRANCH"; then
  cleanup_note="branch delete failed"
fi
git worktree prune || true

if [[ -n "$cleanup_note" ]]; then
  echo "MERGED (cleanup incomplete: $cleanup_note)"
else
  echo "MERGED"
fi
