import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { countPhrase, cyrillicTokens, readJson, readText } from './text-metrics.js'
import type { NameForm, NameStats, NameTableEntry, NameVariantRow } from './types.js'

const VOWELS = new Set([...'аеёиоуыэюя'])
const NAME_ENDINGS = [
  'ой',
  'ей',
  'ом',
  'ем',
  'ам',
  'ям',
  'ах',
  'ях',
  '',
  'а',
  'я',
  'у',
  'ю',
  'е',
  'и',
  'ы',
]

/** Strip a Russian case ending to get the shared stem; `Надя` and `Нади` both yield `Над`. */
function russianStem(form: string): string {
  for (const ending of NAME_ENDINGS) {
    if (ending !== '' && form.endsWith(ending) && form.length - ending.length >= 2) {
      return form.slice(0, -ending.length)
    }
  }
  return form
}

/** Every simple inflection of a stem using the allowed name endings. */
function inflections(form: string): string[] {
  const stem = russianStem(form)
  return NAME_ENDINGS.map((ending) => stem + ending)
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost)
    }
    prev = cur
  }
  return prev[b.length] ?? 0
}

function commonPrefixLength(a: string, b: string): number {
  let length = 0
  const limit = Math.min(a.length, b.length)
  while (length < limit && a[length] === b[length]) length++
  return length
}

function vowelCount(word: string): number {
  let count = 0
  for (const char of word) if (VOWELS.has(char)) count++
  return count
}

/**
 * A token drifts from a pinned form when it is one edit away with a shared two-letter prefix
 * (`Дойл` ↔ `Доул`, `Надия` ↔ `Нади`) or two edits away after the first letter with the same
 * vowel count (`Фиона` ↔ `Файона`). Unrelated words sharing a stem are filtered by the prefix
 * and vowel guards, and callers require the token to be name-like (capitalised, not a common
 * lowercase word).
 */
function isNameVariant(token: string, form: string): boolean {
  if (token[0] !== form[0]) return false
  const distance = levenshtein(token, form)
  if (distance === 1 && commonPrefixLength(token, form) >= 2) return true
  return (
    distance === 2 &&
    token.length >= 5 &&
    vowelCount(token) === vowelCount(form) &&
    commonPrefixLength(token, form) <= 1
  )
}

async function loadNameTable(dir: string): Promise<NameTableEntry[]> {
  const data = await readJson<Record<string, unknown>>(join(dir, 'chapters/names.json'))
  if (data === undefined) return []
  const entries: NameTableEntry[] = []
  for (const group of Object.values(data)) {
    if (typeof group !== 'object' || group === null) continue
    for (const [name, value] of Object.entries(group as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue
      const record = value as Record<string, unknown>
      const ru = record.ru
      if (typeof ru !== 'string' || ru === '') continue
      const gen = typeof record.gen === 'string' && record.gen !== '' ? record.gen : ru
      entries.push({ name, ru, gen })
    }
  }
  return entries
}

async function readRuCorpus(dir: string): Promise<string> {
  const ruDir = join(dir, 'chapters/ru')
  let files: string[]
  try {
    files = await readdir(ruDir)
  } catch {
    return ''
  }
  const parts: string[] = []
  for (const file of files.filter((name) => name.endsWith('.md')).sort()) {
    const text = await readText(join(ruDir, file))
    if (text !== undefined) parts.push(text)
  }
  return parts.join('\n')
}

/**
 * Compare a run's RU chapters against its `chapters/names.json`: count pinned forms and
 * attribute drifting Cyrillic tokens to the closest pinned name. Read-only.
 */
export async function analyzeNames(dir: string): Promise<NameStats | undefined> {
  const table = await loadNameTable(dir)
  if (table.length === 0) return undefined
  const text = await readRuCorpus(dir)
  const tokens = cyrillicTokens(text)

  const lowercaseSeen = new Set<string>()
  for (const token of tokens) {
    const first = token[0] ?? ''
    if (/[а-яё]/.test(first)) lowercaseSeen.add(token.toLowerCase())
  }

  const correct = new Set<string>()
  const forms: NameForm[] = []
  for (const entry of table) {
    const tokenSet = new Set<string>()
    for (const phrase of new Set([entry.ru, entry.gen])) {
      for (const token of cyrillicTokens(phrase)) tokenSet.add(token.toLowerCase())
    }
    const wordCount = cyrillicTokens(entry.ru).length
    for (const token of tokenSet) {
      for (const form of inflections(token)) correct.add(form)
      forms.push({ name: entry.name, token, words: wordCount })
    }
  }

  const variantsByEntry = new Map<string, number>()
  const variantRows = new Map<string, NameVariantRow>()
  for (const raw of tokens) {
    const token = raw.toLowerCase()
    if (token.length < 4 || correct.has(token)) continue
    if (!/[А-ЯЁ]/.test(raw[0] ?? '')) continue
    if (lowercaseSeen.has(token)) continue
    let best: NameForm | undefined
    let bestDistance = Number.POSITIVE_INFINITY
    for (const form of forms) {
      if (!isNameVariant(token, form.token)) continue
      const distance = levenshtein(token, form.token)
      const better =
        best === undefined ||
        distance < bestDistance ||
        (distance === bestDistance && form.words < best.words) ||
        (distance === bestDistance && form.words === best.words && form.name < best.name)
      if (better) {
        best = form
        bestDistance = distance
      }
    }
    if (best === undefined) continue
    variantsByEntry.set(best.name, (variantsByEntry.get(best.name) ?? 0) + 1)
    const key = `${best.name}\u0000${token}`
    const row = variantRows.get(key)
    if (row) row.count += 1
    else variantRows.set(key, { name: best.name, variant: raw, count: 1 })
  }

  let tableHits = 0
  const tableByEntry = new Map<string, number>()
  for (const entry of table) {
    let hits = 0
    for (const phrase of new Set([entry.ru, entry.gen])) hits += countPhrase(text, phrase)
    tableByEntry.set(entry.name, hits)
    tableHits += hits
  }
  const seen = table.filter(
    (entry) => (tableByEntry.get(entry.name) ?? 0) + (variantsByEntry.get(entry.name) ?? 0) > 0,
  ).length

  const entries = table.map((entry) => ({
    name: entry.name,
    table: tableByEntry.get(entry.name) ?? 0,
    variants: variantsByEntry.get(entry.name) ?? 0,
  }))
  entries.sort(
    (x, y) => y.variants - x.variants || y.table - x.table || x.name.localeCompare(y.name),
  )

  const topVariants = [...variantRows.values()]
    .sort(
      (x, y) =>
        y.count - x.count || x.variant.localeCompare(y.variant) || x.name.localeCompare(y.name),
    )
    .slice(0, 5)

  const variantHits = [...variantsByEntry.values()].reduce((sum, value) => sum + value, 0)
  return { entries, seen, tableHits, variantHits, topVariants }
}
