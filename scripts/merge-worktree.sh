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
#                         pnpm exec biome ci .; pnpm build; pnpm typecheck; pnpm test)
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
      sed -n '2,14p' "$0"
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

if ! rebase_onto_base "$BASE_BRANCH"; then
  echo "REBASE_CONFLICT"
  exit 1
fi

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

# Untracked files never block a fast-forward merge; only tracked modifications do.
# The board is exempt: the branch's copy was reset to the base version above,
# so the merge never touches it and main-side row flips survive.
main_dirty() {
  [[ -n "$(git -C "$MAIN_ROOT" status --porcelain --untracked-files=no -- ':!docs/kanban.md')" ]]
}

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

# Run one guardrail command, capturing output; on failure, tail the last 40 lines.
# A vitest command that exits 1 with a fully green suite is the known vitest-worker
# RPC flake — retry it once before failing the merge.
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
  tail -n 40 "$log"
  rm -f "$log"
  return "$rc"
}

if [[ -z "$NO_GUARDRAILS" ]]; then
  if [[ -n "${AT_MERGE_GUARDRAILS:-}" ]]; then
    IFS=';' read -r -a GUARDRAIL_CMDS <<< "$AT_MERGE_GUARDRAILS"
  elif [[ -f package.json && -d node_modules ]]; then
    GUARDRAIL_CMDS=("pnpm exec biome ci ." "pnpm build" "pnpm typecheck" "pnpm test")
  else
    GUARDRAIL_CMDS=()
    echo "[guard] no package.json/node_modules in the worktree — guardrails skipped"
  fi
  for cmd in ${GUARDRAIL_CMDS[@]+"${GUARDRAIL_CMDS[@]}"}; do
    if [[ -z "$cmd" ]]; then continue; fi
    echo "[guard] $cmd"
    if ! run_guard "$cmd"; then
      echo "GUARDRAIL_FAIL: $cmd"
      exit 1
    fi
  done
fi

if ! git -C "$MAIN_ROOT" merge --ff-only "$BRANCH"; then
  echo "MERGE_FAIL"
  exit 1
fi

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
