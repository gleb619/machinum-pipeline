import {
  category,
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  setVariable,
  tool,
  useCase,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { LineParityError, lineParityLinter } from './line-parity-linter.js'
import type { LineParityInput, LineParityReport } from './line-parity-linter.js'
import { runToolStages } from './stage-chain.js'

/** One batch member to lint, with its chapter number and derived envelope. */
interface PairJob {
  n: number
  env: Exchange<LineParityInput>
}

interface PairsSeed {
  env: Exchange<LineParityInput>
  pairs: LineParityInput[]
  nums: number[]
}

interface PairsRun extends PairsSeed {
  jobs: PairJob[]
  reports: Record<string, { errors: number; warnings: number }>
  failure?: LineParityError
}

interface PairsOutcome {
  reports: Record<string, { errors: number; warnings: number }>
  failure?: LineParityError
}

const jobsStage = defineStage(
  'pairs',
  (seed: PairsSeed): PairsRun => ({
    ...seed,
    jobs: seed.pairs.map((pair, i) => ({
      n: seed.nums[i] ?? i + 1,
      env: withItem(seed.env, pair),
    })),
    reports: {},
  }),
)

/** Lints every pair; the first hard error stops the run and is reported on the chapter. */
const pairsLintStage = defineStage(
  'lint',
  async (run: PairsRun, ctx: ToolContext): Promise<PairsRun> => {
    const reports = { ...run.reports }
    for (const job of run.jobs) {
      try {
        const res = await lineParityLinter.invoke(job.env, ctx)
        const report = getVariable<LineParityReport>(res, 'parity') as LineParityReport
        reports[String(job.n)] = { errors: report.errors, warnings: report.warnings }
      } catch (err) {
        if (!(err instanceof LineParityError)) throw err
        return { ...run, reports, failure: new LineParityError(err.report, `chapter ${job.n}`) }
      }
    }
    return { ...run, reports }
  },
)

const pairsReportStage = defineStage(
  'report',
  (run: PairsRun): PairsOutcome => ({ reports: run.reports, failure: run.failure }),
)

/**
 * `lineParityLinter` over every EN/RU pair of a batch (`env.items`); throws (retryable) on the
 * first hard error. Per-chapter `{ errors, warnings }` land in the `parityByChapter` variable, keyed
 * by `chapterNums[i]` (variable).
 */
export const chapterPairsLinter = defineTool<LineParityInput, LineParityInput>({
  name: 'chapter-pairs-linter',
  version: '1.0.0',
  description:
    'lineParityLinter over every EN/RU chapter pair; reports in the parityByChapter variable.',
  annotations: [
    tool('TL205', {
      name: 'chapter-pairs-linter',
      description: 'Runs line parity checks over every EN/RU chapter pair.',
      refs: ['UC057'],
    }),
    useCase('UC057'),
    category(['validator']),
  ],
  args: [
    itemArg({
      type: 'object',
      description: 'EN/RU chapter pair `{ en, ru }` (or batch `items`) to lint',
    }),
    variableArg({
      name: 'chapterNums',
      type: 'number[]',
      description: 'chapter numbers keyed per batch item; defaults to 1-based position',
    }),
    variableArg({
      name: 'parityByChapter',
      type: 'object',
      direction: 'out',
      description: 'per-chapter error/warning counts keyed by chapter number',
    }),
  ],
  async invoke(env, ctx) {
    const outcome = await runToolStages<PairsSeed, PairsOutcome>(
      { ctx, toolName: 'chapter-pairs-linter', exchangeId: env.id },
      'chapter-pairs-linter',
      {
        env,
        pairs: env.items ?? [itemOf(env)],
        nums: getVariable<number[]>(env, 'chapterNums') ?? [],
      },
      jobsStage,
      pairsLintStage,
      pairsReportStage,
    )
    if (outcome.failure) throw outcome.failure
    return setVariable(env, 'parityByChapter', outcome.reports)
  },
})
