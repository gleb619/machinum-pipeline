#!/bin/bash
# Benchmark: CLI startup cost, measured as CPU time (user+sys) of `mt --version`.
# CPU time is used instead of wall clock because this box is shared and wall
# clock swings 3x under load from unrelated jobs.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

if ! pnpm --filter @mt/cli build >/tmp/ar-build.log 2>&1; then
  echo "BUILD FAILED" >&2
  tail -30 /tmp/ar-build.log >&2
  exit 1
fi

python3 - <<'PY'
import resource, statistics, subprocess, sys, time

CMD = ["node", "packages/cli/dist/index.js", "--version"]
RUNS = 9


def once():
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    t0 = time.perf_counter()
    p = subprocess.run(CMD, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    wall = (time.perf_counter() - t0) * 1000
    after = resource.getrusage(resource.RUSAGE_CHILDREN)
    if p.returncode != 0:
        sys.exit(f"FAIL: rc={p.returncode} stderr={p.stderr.decode()[:500]}")
    if p.stdout.strip() != b"mt 0.1.0":
        sys.exit(f"FAIL: unexpected --version output: {p.stdout[:200]!r}")
    cpu = (after.ru_utime - before.ru_utime + after.ru_stime - before.ru_stime) * 1000
    return cpu, wall


once()  # warm-up (node/module file cache), discarded
runs = [once() for _ in range(RUNS)]
cpu = statistics.median(r[0] for r in runs)
wall = statistics.median(r[1] for r in runs)
print(f"TIMING start startup")
print(f"METRIC cpu_ms={cpu:.1f}")
print(f"METRIC wall_ms={wall:.1f}")
print(f"TIMING end startup")
PY
