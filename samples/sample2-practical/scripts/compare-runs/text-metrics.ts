import { readFile } from 'node:fs/promises'

const CYRILLIC_WORD = /[Ѐ-ӿ]+/gu

export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf-8')
  } catch {
    return undefined
  }
}

export async function readJson<T>(path: string): Promise<T | undefined> {
  const text = await readText(path)
  if (text === undefined) return undefined
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

export function count(re: RegExp, text: string): number {
  return text.match(re)?.length ?? 0
}

export function words(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length
}

export function cyrillicTokens(text: string): string[] {
  return text.match(CYRILLIC_WORD) ?? []
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Count whole Cyrillic-word occurrences of `phrase` in `text` (case-insensitive). */
export function countPhrase(text: string, phrase: string): number {
  if (phrase === '') return 0
  const re = new RegExp(`(?<![\\u0400-\\u04ff])${escapeRegExp(phrase)}(?![\\u0400-\\u04ff])`, 'giu')
  return text.match(re)?.length ?? 0
}
