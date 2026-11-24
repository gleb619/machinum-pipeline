import type { Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { KNOWN_ENTRIES, type MeasuredPath, type SizeEntry } from './types.js'
import { toMb } from './util.js'

export async function measurePath(target: string): Promise<MeasuredPath> {
  let stats: Awaited<ReturnType<typeof lstat>>
  try {
    stats = await lstat(target)
  } catch {
    return { exists: false, type: 'file', bytes: 0, files: 0 }
  }

  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    return { exists: true, type: 'file', bytes: stats.size, files: 1 }
  }

  let bytes = 0
  let files = 0
  try {
    for (const entry of await readdir(target, { withFileTypes: true })) {
      const child = join(target, entry.name)
      if (entry.isDirectory()) {
        const nested = await measurePath(child)
        bytes += nested.bytes
        files += nested.files
      } else {
        try {
          const childStats = await lstat(child)
          bytes += childStats.size
          files++
        } catch {
          // Vanished between readdir and lstat; skip it.
        }
      }
    }
  } catch {
    // Unreadable directory: report what was measured so far.
  }
  return { exists: true, type: 'dir', bytes, files }
}

export async function topLevelEntries(stateRoot: string): Promise<SizeEntry[]> {
  let dirents: Dirent[]
  try {
    dirents = await readdir(stateRoot, { withFileTypes: true })
  } catch {
    return []
  }

  const names = new Set(dirents.map((entry) => entry.name))
  const entries: SizeEntry[] = []
  for (const name of KNOWN_ENTRIES) {
    if (!names.has(name)) continue
    const measured = await measurePath(join(stateRoot, name))
    if (!measured.exists) continue
    entries.push(sizeEntry(name, measured))
  }

  const known = new Set<string>(KNOWN_ENTRIES)
  let otherBytes = 0
  let otherFiles = 0
  let otherIsDir = false
  let hasOther = false
  for (const entry of dirents) {
    if (known.has(entry.name)) continue
    hasOther = true
    const measured = await measurePath(join(stateRoot, entry.name))
    otherBytes += measured.bytes
    otherFiles += measured.files
    if (measured.type === 'dir') otherIsDir = true
  }
  if (hasOther) {
    entries.push({
      name: 'other',
      type: otherIsDir ? 'dir' : 'file',
      bytes: otherBytes,
      mb: toMb(otherBytes),
      files: otherFiles,
    })
  }

  return entries
}

function sizeEntry(name: string, measured: MeasuredPath): SizeEntry {
  return {
    name,
    type: measured.type,
    bytes: measured.bytes,
    mb: toMb(measured.bytes),
    files: measured.files,
  }
}
