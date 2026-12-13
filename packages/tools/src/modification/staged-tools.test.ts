import { execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exchange, MdOutputEntry, MetricsEvent, ToolContext } from '@mt/core'
import {
  MD_OUTPUTS_VARIABLE,
  createExchange,
  getVariable,
  itemOf,
  setVariable,
  withBatchMembers,
  withMeta,
} from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBatchTitleTranslator } from './batch-title-translator.js'
import { tagWithGlossary, writeSummaries, writeTitles } from './book-outputs.js'
import { createGitCommit, createGitReset, createGitStage } from './git-tools.js'
import {
  type PreprocessRow,
  VAR_PREPROCESS_ROW,
  createPreprocessChapterTool,
  createWritePreprocessReport,
} from './preprocess.js'
import { schemaDocBuild } from './schema-doc.js'

const noop = () => {}

/** Tool context with an in-memory metrics recorder, plus the events it collected. */
function metricsCtx(
  root: string,
  settings: Record<string, unknown> = {},
  env: Record<string, string> = {},
): { ctx: ToolContext; events: MetricsEvent[] } {
  const events: MetricsEvent[] = []
  const ctx = {
    run: {
      runId: 'run-1',
      pipelineId: 'pipe-1',
      global: { project: { root }, settings, env },
      logger: { debug: noop, info: noop, warn: noop, error: noop },
      metrics: {
        runId: 'run-1',
        record: (event: MetricsEvent) => events.push(event),
        close: async () => {},
      },
    },
    step: { stepId: 'step-1', name: 'tool', type: 'tool', index: 0 },
  } as unknown as ToolContext
  return { ctx, events }
}

/** Assert the recorded stage events name `tool` and the expected stages, all `ok`, in order. */
function expectStages(events: MetricsEvent[], tool: string, stages: string[]): void {
  const stageEvents = events.filter((event) => event.stepType === 'stage')
  expect(stageEvents.map((event) => event.stagePath)).toEqual(stages.map((stage) => [tool, stage]))
  expect(stageEvents.map((event) => event.toolName)).toEqual(stages.map(() => tool))
  expect(stageEvents.map((event) => event.outcome)).toEqual(stages.map(() => 'ok'))
}

function outputsOf(exchange: Exchange<unknown>): MdOutputEntry[] {
  return getVariable<MdOutputEntry[]>(exchange, MD_OUTPUTS_VARIABLE) ?? []
}

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mt-staged-tools-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('staged modification tools', () => {
  it('stages write-summaries collect -> compose -> emit', async () => {
    const { ctx, events } = metricsCtx(root)
    const markdown = `# Chapter 1: Start\n\n${Array.from({ length: 60 }, () => 'word').join(' ')}`
    const env = setVariable(createExchange(markdown), 'summaryByItem', [
      'The first event happened today. Then the second event happened.',
    ])

    const out = await writeSummaries.invoke(env, ctx)

    expect(outputsOf(out)[0]?.filename).toBe('chapter1.summary.md')
    expectStages(events, 'write-summaries', ['collect', 'compose', 'emit'])
  })

  it('stages write-titles collect -> compose -> emit', async () => {
    const { ctx, events } = metricsCtx(root)
    const chapters = ['# Chapter 1: Start', '# Chapter 2: End']
    const translated = [{ text: '# Глава 1: Начало' }, { text: '# Глава 2: Конец' }]
    const env = setVariable(createExchange(translated), 'chapters', chapters)

    const out = await writeTitles.invoke(env, ctx)

    const titles = JSON.parse(outputsOf(out)[0]?.content ?? '{}') as Record<string, unknown>
    expect(titles['1']).toEqual({ en: 'Chapter 1: Start', ru: 'Глава 1: Начало' })
    expectStages(events, 'write-titles', ['collect', 'compose', 'emit'])
  })

  it('stages tag-with-glossary resolve -> load -> tag', async () => {
    const { ctx, events } = metricsCtx(root)
    const tool = tagWithGlossary(root)

    const out = await tool.invoke(createExchange('Chapter text'), ctx)

    expect(itemOf(out)).toBe('Chapter text')
    expectStages(events, 'tag-with-glossary', ['resolve', 'load', 'tag'])
  })

  it('stages preprocess-chapter plan -> decide -> llm -> clean -> record on a passing chapter', async () => {
    const artifact = join(root, 'chapters', 'schema', 'quality.json')
    mkdirSync(join(root, 'chapters', 'schema'), { recursive: true })
    writeFileSync(
      artifact,
      JSON.stringify({ verdict: 'preprocess', chapters: [{ n: 1, pass: true }] }),
    )
    const { ctx, events } = metricsCtx(root, { 'gates.preprocess.artifact': artifact })
    const tool = createPreprocessChapterTool({
      llm: () => {
        throw new Error('llm must not be resolved for a passing chapter')
      },
    })

    const out = await tool.invoke(
      withMeta(createExchange('passing chapter'), { chapterNum: 1 }),
      ctx,
    )

    expect(itemOf(out)).toBe('passing chapter')
    expect(getVariable<PreprocessRow>(out, VAR_PREPROCESS_ROW)?.calls).toBe(0)
    expectStages(events, 'preprocess-chapter', ['plan', 'decide', 'llm', 'clean', 'record'])
  })

  it('stages write-preprocess-report plan -> collect -> aggregate -> emit', async () => {
    const artifact = join(root, 'chapters', 'schema', 'quality.json')
    mkdirSync(join(root, 'chapters', 'schema'), { recursive: true })
    writeFileSync(
      artifact,
      JSON.stringify({ verdict: 'preprocess', chapters: [{ n: 1, pass: false }] }),
    )
    const { ctx, events } = metricsCtx(root, {
      'gates.preprocess.artifact': artifact,
      'gates.preprocess.force': true,
    })
    const members = [
      setVariable(withMeta(createExchange('chapter one'), { chapterNum: 1 }), VAR_PREPROCESS_ROW, {
        n: 1,
        text: 'chapter one',
        llmFixed: true,
        linesChanged: 2,
        digitsEqual: true,
        calls: 1,
      } satisfies PreprocessRow),
      setVariable(withMeta(createExchange('chapter two'), { chapterNum: 2 }), VAR_PREPROCESS_ROW, {
        n: 2,
        text: 'chapter two',
        llmFixed: false,
        linesChanged: 0,
        digitsEqual: true,
        calls: 0,
      } satisfies PreprocessRow),
    ]
    const batch = withBatchMembers(
      createExchange(
        members.map((member) => itemOf(member)),
        { items: members.map((member) => itemOf(member)) },
      ),
      members,
    ) as Exchange<unknown>

    const out = await createWritePreprocessReport().invoke(batch, ctx)

    expect(outputsOf(out)[0]?.filename).toBe('preprocess-report.json')
    expectStages(events, 'write-preprocess-report', ['plan', 'collect', 'aggregate', 'emit'])
  })

  it('stages schema-doc-build collect -> compose -> render -> record', async () => {
    const { ctx, events } = metricsCtx(root)
    const env = withMeta(createExchange('# Chapter 1: Start\n\nBody.'), { chapterNum: 1 })

    const out = await schemaDocBuild.invoke(env, ctx)

    expect(itemOf(out)).toContain('# Chapter 1: Start')
    expectStages(events, 'schema-doc-build', ['collect', 'compose', 'render', 'record'])
  })

  it('stages batch-title-translator collect -> reuse -> prompt -> call -> parse -> lint -> assemble', async () => {
    const { ctx, events } = metricsCtx(root)
    const reply = [
      '<result><id>1</id><translated>Глава 1: Дорога</translated></result>',
      '<result><id>2</id><translated>Глава 2: Тьма</translated></result>',
    ].join('\n')
    const tool = createBatchTitleTranslator({
      chaptersDir: root,
      reuseTitles: false,
      call: async () => ({
        content: reply,
        model: 'stub',
        tokens: 10,
        promptTokens: 8,
        completionTokens: 2,
        finishReason: 'stop',
      }),
    })
    const first = { text: '# Chapter 1: The Road', targetLang: 'ru' }
    const input = [first, { text: '# Chapter 2: Dark', targetLang: 'ru' }]

    const out = await tool.invoke(createExchange(first, { items: input }), ctx)

    expect(itemOf(out)).toEqual([{ text: '# Глава 1: Дорога' }, { text: '# Глава 2: Тьма' }])
    expectStages(events, 'batch-title-translator', [
      'collect',
      'reuse',
      'prompt',
      'call',
      'parse',
      'lint',
      'assemble',
    ])
  })
})

describe('staged git tools', () => {
  function git(args: string): string {
    return execSync(`git ${args}`, { cwd: root, encoding: 'utf8' }).trimEnd()
  }

  beforeEach(() => {
    git('init')
    git('config user.email "test@test.com"')
    git('config user.name "Test User"')
    git('config commit.gpgsign false')
    writeFileSync(join(root, 'initial.txt'), 'initial')
    git('add initial.txt')
    git('commit -m "initial"')
  })

  it('stages git-stage verify -> stage -> count -> record', async () => {
    const { ctx, events } = metricsCtx(root)
    writeFileSync(join(root, 'a.txt'), 'a')

    const out = await createGitStage({ pathspecs: ['a.txt'] }).invoke(
      createExchange('payload'),
      ctx,
    )

    expect(out.meta.gitStaged).toBe(1)
    expectStages(events, 'git-stage', ['verify', 'stage', 'count', 'record'])
  })

  it('stages git-reset verify -> reset -> record', async () => {
    const { ctx, events } = metricsCtx(root)
    writeFileSync(join(root, 'a.txt'), 'a')
    git('add a.txt')

    const out = await createGitReset().invoke(createExchange('payload'), ctx)

    expect(out.meta.gitReset).toBe('mixed')
    expectStages(events, 'git-reset', ['verify', 'reset', 'record'])
  })

  it('stages git-commit verify -> stage -> status -> message -> commit -> record', async () => {
    const { ctx, events } = metricsCtx(root)
    writeFileSync(join(root, 'a.txt'), 'a')

    const out = await createGitCommit({ message: 'staged commit' }).invoke(
      createExchange('payload'),
      ctx,
    )

    expect(out.meta.commitMessage).toBe('staged commit')
    expectStages(events, 'git-commit', ['verify', 'stage', 'status', 'message', 'commit', 'record'])
  })

  it('stages git-commit with nothing to commit through every stage', async () => {
    const { ctx, events } = metricsCtx(root)

    const out = await createGitCommit().invoke(createExchange('payload'), ctx)

    expect(out.meta.commit).toBeNull()
    expectStages(events, 'git-commit', ['verify', 'stage', 'status', 'message', 'commit', 'record'])
  })
})
