import { afterEach, describe, expect, it } from 'vitest'
import {
  SCRIPT_RUN_LINE_CAP,
  appendScriptOutput,
  createScriptRun,
  findRunningScriptRun,
  finishScriptRun,
  getScriptRun,
  resetScriptRegistry,
  scriptRunSnapshot,
  stopScriptRun,
} from './script-run-registry.js'

afterEach(() => {
  resetScriptRegistry()
})

function makeRun(name = 'demo', projectRoot = '/project'): ReturnType<typeof createScriptRun> {
  return createScriptRun({ projectRoot, name, command: `pnpm run ${name}` })
}

describe('script run registry', () => {
  it('keeps the tail of the ring buffer with monotonic seq', () => {
    const record = makeRun()
    const lines = Array.from({ length: SCRIPT_RUN_LINE_CAP + 100 }, (_, index) => `line-${index}`)
    appendScriptOutput(record.id, 'stdout', `${lines.join('\n')}\n`)

    expect(record.lines).toHaveLength(SCRIPT_RUN_LINE_CAP)
    expect(record.lines[0]).toBe('line-100')
    expect(record.lines.at(-1)).toBe(`line-${SCRIPT_RUN_LINE_CAP + 99}`)
    expect(record.seq).toBe(SCRIPT_RUN_LINE_CAP + 100)

    const snapshot = scriptRunSnapshot(record.id)
    expect(snapshot?.lines[0]?.seq).toBe(101)
    expect(snapshot?.lines).toHaveLength(SCRIPT_RUN_LINE_CAP)
  })

  it('filters lines by since and reports nextSince', () => {
    const record = makeRun()
    appendScriptOutput(record.id, 'stdout', 'one\ntwo\n')
    appendScriptOutput(record.id, 'stderr', 'oops\n')

    const all = scriptRunSnapshot(record.id)
    expect(all?.lines.map((line) => line.seq)).toEqual([1, 2, 3])
    expect(all?.lines.map((line) => line.stream)).toEqual(['stdout', 'stdout', 'stderr'])
    expect(all?.nextSince).toBe(3)

    const after = scriptRunSnapshot(record.id, 2)
    expect(after?.lines.map((line) => line.text)).toEqual(['oops'])
    expect(after?.nextSince).toBe(3)

    appendScriptOutput(record.id, 'stdout', 'four\n')
    expect(scriptRunSnapshot(record.id, 3)?.lines.map((line) => line.text)).toEqual(['four'])
  })

  it('carries a partial line until the next chunk or finish', () => {
    const record = makeRun()
    appendScriptOutput(record.id, 'stdout', 'par')
    appendScriptOutput(record.id, 'stdout', 'tial\nnext')

    expect(record.lines).toEqual(['partial'])
    finishScriptRun(record.id, 0)
    expect(record.lines).toEqual(['partial', 'next'])
  })

  it('transitions running -> done/failed and records the exit code', () => {
    const ok = makeRun('ok')
    expect(ok.status).toBe('running')
    expect(ok.exitCode).toBeNull()
    finishScriptRun(ok.id, 0)
    expect(ok.status).toBe('done')
    expect(ok.exitCode).toBe(0)
    expect(ok.endedAt).toBeDefined()

    const bad = makeRun('bad')
    finishScriptRun(bad.id, 2)
    expect(bad.status).toBe('failed')
    expect(bad.exitCode).toBe(2)

    expect(findRunningScriptRun('/project', 'ok')).toBeUndefined()
  })

  it('marks an active run stopped and keeps it stopped when the child exits', () => {
    const record = makeRun('stopped')
    expect(findRunningScriptRun('/project', 'stopped')).toBe(record)
    expect(findRunningScriptRun('/other', 'stopped')).toBeUndefined()

    expect(stopScriptRun(record.id)).toBe(true)
    expect(record.status).toBe('stopped')
    expect(record.endedAt).toBeDefined()

    finishScriptRun(record.id, null)
    expect(record.status).toBe('stopped')
    expect(getScriptRun(record.id)?.status).toBe('stopped')
    expect(stopScriptRun('unknown')).toBe(false)
    expect(scriptRunSnapshot('unknown')).toBeUndefined()
  })
})
