import { BOOK_STAGES } from '../run-book.js'
import type { ChapterQuality, NameEntryStats, RunData, RunDefects } from './types.js'

function shortHead(head: string | null | undefined): string {
  return head ? head.slice(0, 10) : '-'
}

function stageOrder(a: RunData, b: RunData): string[] {
  const seen = new Set<string>([
    ...Object.keys(a.timings?.stages ?? {}),
    ...Object.keys(b.timings?.stages ?? {}),
  ])
  const ordered: string[] = BOOK_STAGES.filter((stage) => seen.has(stage))
  for (const stage of seen) if (!ordered.includes(stage)) ordered.push(stage)
  return ordered
}

function fmtMs(ms: number | undefined): string {
  return ms === undefined ? '-' : (ms / 1000).toFixed(2)
}

function fmtNumber(value: number, digits: number): string {
  return value.toFixed(digits)
}

function metaCell(value: string | undefined): string {
  return value === undefined || value === '' ? '-' : value
}

function configDiffRows(a: RunData, b: RunData): Array<[string, string, string]> {
  const keys = new Set([...Object.keys(a.meta?.knobs ?? {}), ...Object.keys(b.meta?.knobs ?? {})])
  const rows: Array<[string, string, string]> = []
  for (const key of [...keys].sort()) {
    const left = metaCell(a.meta?.knobs[key])
    const right = metaCell(b.meta?.knobs[key])
    if (left !== right) rows.push([key, left, right])
  }
  return rows
}

function modelStageRows(a: RunData, b: RunData): Array<[string, string, string]> {
  const keys = new Set([
    ...Object.keys(a.meta?.resolved.perStage ?? {}),
    ...Object.keys(b.meta?.resolved.perStage ?? {}),
  ])
  return [...keys]
    .sort()
    .map((stage) => [
      stage,
      metaCell(a.meta?.resolved.perStage[stage]),
      metaCell(b.meta?.resolved.perStage[stage]),
    ])
}

function qualityRow(chapter: number, qa?: ChapterQuality, qb?: ChapterQuality): string {
  const cells: string[] = [`chapter ${chapter}`]
  const pair = (pick: (q: ChapterQuality) => string, blank = '-') =>
    cells.push(qa ? pick(qa) : blank, qb ? pick(qb) : blank)
  pair((q) => String(q.enLines))
  pair((q) => String(q.ruLines))
  pair((q) => String(q.parityErrors))
  pair((q) => fmtNumber(q.cyrShare, 2))
  pair((q) => fmtNumber(q.lenRatio, 2))
  pair((q) => String(q.foreignScript))
  pair((q) => String(q.metadataLeaks))
  const defective = (qa && !qa.ok) || (qb && !qb.ok)
  if (defective) cells[0] = `**chapter ${chapter}**`
  return `| ${cells.join(' | ')} |`
}

/** Render the header, model/config/time/quality/names tables and the verdict. Pure. */
export function buildMarkdown(
  a: RunData,
  b: RunData,
  defects: { a: RunDefects; b: RunDefects; total: number },
): string {
  const lines: string[] = []
  lines.push(`# Run comparison: ${a.label} vs ${b.label}`)
  lines.push('')
  lines.push('| field | A | B |')
  lines.push('|---|---|---|')
  lines.push(`| label | ${a.label} | ${b.label} |`)
  lines.push(`| git HEAD | ${shortHead(a.meta?.gitHead)} | ${shortHead(b.meta?.gitHead)} |`)
  lines.push(`| ran at | ${metaCell(a.meta?.createdAt)} | ${metaCell(b.meta?.createdAt)} |`)
  lines.push(
    `| backend | ${metaCell(a.meta?.resolved.tool)} | ${metaCell(b.meta?.resolved.tool)} |`,
  )
  lines.push(`| chapters (EN / RU) | ${a.enFiles} / ${a.ruFiles} | ${b.enFiles} / ${b.ruFiles} |`)
  lines.push('')
  lines.push('## Resolved models')
  lines.push('')
  lines.push('| stage | A | B |')
  lines.push('|---|---|---|')
  for (const row of modelStageRows(a, b)) lines.push(`| ${row.join(' | ')} |`)
  lines.push('')

  lines.push('## Config diff')
  lines.push('')
  const diffs = configDiffRows(a, b)
  if (diffs.length === 0) {
    lines.push('No differing knobs.')
  } else {
    lines.push('| knob | A | B |')
    lines.push('|---|---|---|')
    for (const row of diffs) lines.push(`| ${row.join(' | ')} |`)
  }
  lines.push('')

  lines.push('## Time')
  lines.push('')
  lines.push('| stage | A (s) | B (s) | delta (s) | × |')
  lines.push('|---|---|---|---|---|')
  for (const stage of stageOrder(a, b)) {
    const left = a.timings?.stages[stage]?.ms
    const right = b.timings?.stages[stage]?.ms
    const delta = left !== undefined && right !== undefined ? (right - left) / 1000 : undefined
    const ratio =
      left !== undefined && right !== undefined && left > 0 ? (right / left).toFixed(2) : '-'
    lines.push(
      `| ${stage} | ${fmtMs(left)} | ${fmtMs(right)} | ${delta === undefined ? '-' : delta.toFixed(2)} | ${ratio} |`,
    )
  }
  const totalA = a.timings?.totalMs
  const totalB = b.timings?.totalMs
  const totalDelta =
    totalA !== undefined && totalB !== undefined ? ((totalB - totalA) / 1000).toFixed(2) : '-'
  const totalRatio =
    totalA !== undefined && totalB !== undefined && totalA > 0 ? (totalB / totalA).toFixed(2) : '-'
  lines.push(`| **total** | ${fmtMs(totalA)} | ${fmtMs(totalB)} | ${totalDelta} | ${totalRatio} |`)
  lines.push('')
  const chaptersA = a.timings?.stages.chapters?.ms
  const chaptersB = b.timings?.stages.chapters?.ms
  const perChapter = (ms: number | undefined, files: number) =>
    ms !== undefined && files > 0 ? `${(ms / files).toFixed(0)} ms` : '-'
  lines.push(
    `chapters stage: A ${perChapter(chaptersA, a.ruFiles)}/chapter, B ${perChapter(chaptersB, b.ruFiles)}/chapter`,
  )
  lines.push('')

  lines.push('## Quality')
  lines.push('')
  lines.push(
    '| chapter | EN A | EN B | RU A | RU B | err A | err B | cyr A | cyr B | ratio A | ratio B | foreign A | foreign B | leaks A | leaks B |',
  )
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  const allChapters = [...new Set([...a.chapters, ...b.chapters].map((c) => c.chapter))].sort(
    (x, y) => x - y,
  )
  for (const chapter of allChapters) {
    lines.push(
      qualityRow(
        chapter,
        a.chapters.find((c) => c.chapter === chapter),
        b.chapters.find((c) => c.chapter === chapter),
      ),
    )
  }
  lines.push('')
  const defectNotes = [
    ...a.chapters.map((c) => ({ run: 'A', c })),
    ...b.chapters.map((c) => ({ run: 'B', c })),
  ]
    .filter((entry) => !entry.c.ok)
    .map(
      (entry) =>
        `- ${entry.run} chapter ${entry.c.chapter}: ${entry.c.firstIssue ?? 'defect'} (errors ${entry.c.parityErrors}, foreign ${entry.c.foreignScript}, leaks ${entry.c.metadataLeaks})`,
    )
  if (defectNotes.length > 0) {
    lines.push('Defects:')
    lines.push('')
    for (const note of defectNotes) lines.push(note)
    lines.push('')
  }

  lines.push('## Names')
  lines.push('')
  const nameSummary = (run: RunData) =>
    run.names === undefined
      ? 'n/a (no chapters/names.json)'
      : `${run.names.seen} table name(s), ${run.names.tableHits} pinned hits, ${run.names.variantHits} variant hits`
  lines.push(`- **${a.label}**: ${nameSummary(a)}`)
  lines.push(`- **${b.label}**: ${nameSummary(b)}`)
  lines.push('')
  const variantRowsA = a.names?.topVariants ?? []
  const variantRowsB = b.names?.topVariants ?? []
  if (variantRowsA.length === 0 && variantRowsB.length === 0) {
    lines.push('No name variants in either run.')
  } else {
    lines.push('| run | name → variant | hits |')
    lines.push('|---|---|---|')
    for (const row of variantRowsA) {
      lines.push(`| A | ${row.name} → ${row.variant} | ${row.count} |`)
    }
    for (const row of variantRowsB) {
      lines.push(`| B | ${row.name} → ${row.variant} | ${row.count} |`)
    }
  }
  lines.push('')
  const perName = new Map<string, { a?: NameEntryStats; b?: NameEntryStats }>()
  for (const stat of a.names?.entries ?? []) perName.set(stat.name, { a: stat })
  for (const stat of b.names?.entries ?? []) {
    const existing = perName.get(stat.name) ?? {}
    perName.set(stat.name, { ...existing, b: stat })
  }
  if (perName.size > 0) {
    const rows = [...perName.entries()].sort(([nameX, x], [nameY, y]) => {
      const variants =
        (y.a?.variants ?? 0) + (y.b?.variants ?? 0) - (x.a?.variants ?? 0) - (x.b?.variants ?? 0)
      if (variants !== 0) return variants
      const table = (y.a?.table ?? 0) + (y.b?.table ?? 0) - (x.a?.table ?? 0) - (x.b?.table ?? 0)
      if (table !== 0) return table
      return nameX.localeCompare(nameY)
    })
    const cell = (stat?: NameEntryStats) =>
      stat === undefined ? '-' : `${stat.table}/${stat.variants}`
    lines.push('| name | A table/variant | B table/variant |')
    lines.push('|---|---|---|')
    for (const [name, stats] of rows) {
      lines.push(`| ${name} | ${cell(stats.a)} | ${cell(stats.b)} |`)
    }
    lines.push('')
  }

  const verdict = (run: RunData, summary: RunDefects) =>
    `- **${run.label}**: parity ok ${summary.okChapters}/${summary.chapters} chapters; ${summary.hard} hard defect(s); ${fmtMs(run.timings?.totalMs)}s total`
  const nameVerdict = (run: RunData) =>
    run.names === undefined
      ? `- **${run.label}** names: n/a`
      : `- **${run.label}** names: ${run.names.seen} table name(s), ${run.names.tableHits} pinned hits, ${run.names.variantHits} variant hits`
  const variantsOf = (run: RunData) => run.names?.variantHits ?? 0
  const qualityWinner =
    defects.a.hard !== defects.b.hard
      ? defects.a.hard < defects.b.hard
        ? a.label
        : b.label
      : variantsOf(a) === variantsOf(b)
        ? 'tie'
        : variantsOf(a) < variantsOf(b)
          ? a.label
          : b.label
  const speedWinner =
    totalA === undefined || totalB === undefined
      ? 'unknown (missing timings)'
      : totalA === totalB
        ? 'tie'
        : totalA < totalB
          ? a.label
          : b.label

  lines.push('## Verdict')
  lines.push('')
  lines.push(verdict(a, defects.a))
  lines.push(verdict(b, defects.b))
  lines.push(nameVerdict(a))
  lines.push(nameVerdict(b))
  lines.push('')
  lines.push(`quality winner: **${qualityWinner}**`)
  lines.push(`speed winner: **${speedWinner}**`)
  lines.push('')

  return lines.join('\n')
}
