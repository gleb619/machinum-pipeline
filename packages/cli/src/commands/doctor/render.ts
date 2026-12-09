import type { DoctorCheck, DoctorDocument } from './types.js'

function lineOf(entry: DoctorCheck, idWidth: number): string {
  const subject = entry.stage !== undefined ? `${entry.id} ${entry.stage}` : entry.id
  return `${entry.status.padEnd(4)} ${subject.padEnd(idWidth)} ${entry.message}`
}

export function renderDoctor(document: DoctorDocument): string {
  const width = Math.max(...document.checks.map((entry) => entry.id.length), 'checks'.length)
  const subjectWidth = Math.max(
    width,
    ...document.checks.map((entry) =>
      entry.stage !== undefined ? entry.id.length + entry.stage.length + 1 : entry.id.length,
    ),
  )
  const lines = [
    `mt doctor — ${document.project.name} (${document.project.root})`,
    `backend: ${document.backend.tool} / ${document.backend.model}`,
    ...document.checks.map((entry) => lineOf(entry, subjectWidth)),
    `summary: ${document.counts.ok} ok, ${document.counts.warn} warn, ${document.counts.fail} fail`,
  ]
  return lines.join('\n')
}
