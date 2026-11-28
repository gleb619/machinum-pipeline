/**
 * Preference-data provenance (T259): one `.mt/scored-candidates.jsonl` line per scored fan-out
 * call. The line keeps the exact prompt and every raw reply, so an offline export can turn the
 * scored outcome into `chosen`/`rejected` training pairs without touching the run itself.
 */
import type {
  CandidateReportEntry,
  CandidateReportRow,
  CandidateStage,
} from '../quality/scored-candidates.js'
import { appendCandidateReport, hashPrompt } from '../quality/scored-candidates.js'
import type { ScoredCandidateResult } from './scored-stage.js'

/** Report location relative to the project root; `MT_SCORED=1` runs append to it. */
export const SCORED_REPORT_FILE = '.mt/scored-candidates.jsonl'

export interface ScoredReportInput {
  /** Stage label (`translate`, ...). */
  stage: string
  chapter?: number
  system: string
  user: string
  results: readonly ScoredCandidateResult[]
  winnerId: string
  /** Top-two score difference of the call. */
  scoreGap: number
}

function reportRow(result: ScoredCandidateResult, stage: string): CandidateReportRow {
  return {
    id: result.candidate.id,
    tool: stage,
    model: result.candidate.model ?? result.label,
    // The fan-out scorer emits one score: a hard-gated reply scores 0.
    eligible: result.outcome === 'ok' && result.score > 0,
    score: result.score,
    latencyMs: result.latencyMs,
    completionTokens: result.completionTokens,
    content: result.content,
    ...(result.finishReason !== undefined ? { finishReason: result.finishReason } : {}),
    ...(result.error !== undefined ? { error: result.error } : {}),
  }
}

export function buildScoredReportEntry(input: ScoredReportInput): CandidateReportEntry {
  return {
    stage: input.stage as CandidateStage,
    ...(input.chapter !== undefined ? { chapter: input.chapter } : {}),
    promptHash: hashPrompt(`${input.system}\u0000${input.user}`),
    prompt: { system: input.system, user: input.user },
    candidates: input.results.map((result) => reportRow(result, input.stage)),
    winner: input.winnerId,
    scoreGap: input.scoreGap,
  }
}

export function appendScoredReport(path: string, input: ScoredReportInput): void {
  appendCandidateReport(path, buildScoredReportEntry(input))
}
