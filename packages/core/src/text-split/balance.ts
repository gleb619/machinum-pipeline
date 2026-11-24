import { BALANCE_ALLOWED_DEVIATION, splitLines } from './tokens.js'

interface TextChunk {
  lines: string[]
  totalLength: number
}

/**
 * Port of machinum.extract.util.TextBalancer.
 * Distributes lines into a fixed number of chunks so each chunk's total
 * length (including newline delimiters) is close to the target size.
 */
export function balanceText(text: string, numChunks: number): string[] {
  if (numChunks <= 1) return [text]

  const lines = splitLines(text)
  const totalLength = lines.reduce((sum, line) => sum + line.length + 1, 0)
  const targetChunkSize = Math.max(1, Math.floor(totalLength / numChunks))
  const allowedDeviation = targetChunkSize * BALANCE_ALLOWED_DEVIATION

  const chunks: TextChunk[] = Array.from({ length: numChunks }, () => ({
    lines: [],
    totalLength: 0,
  }))

  let currentIndex = 0
  for (const line of lines) {
    const chunk = chunks[currentIndex]
    if (chunk === undefined) {
      throw new Error('balanceText: currentIndex out of bounds')
    }
    chunk.lines.push(line)
    chunk.totalLength += line.length + 1
    if (chunk.totalLength > targetChunkSize && currentIndex < numChunks - 1) {
      currentIndex++
    }
  }

  for (let i = 0; i < chunks.length - 1; i++) {
    const currentChunk = chunks[i]
    const nextChunk = chunks[i + 1]
    if (currentChunk === undefined || nextChunk === undefined) {
      throw new Error('balanceText: chunk index out of bounds during rebalance')
    }
    while (
      currentChunk.totalLength > targetChunkSize + allowedDeviation &&
      nextChunk.lines.length > 0
    ) {
      const lastLine = currentChunk.lines.pop()
      if (lastLine === undefined) break
      currentChunk.totalLength -= lastLine.length + 1
      nextChunk.lines.unshift(lastLine)
      nextChunk.totalLength += lastLine.length + 1
    }
  }

  const balanced = chunks.map((chunk) => chunk.lines.join('\n')).filter((chunk) => chunk.length > 0)
  return balanced.length > 0 ? balanced : ['']
}

/**
 * Adds an overlap of the first `overlapSize` characters from each chunk to
 * the previous chunk (matches machinum.processor.core.SplitStrategy.Balanced).
 */
export function overlap(input: string[], overlapSize: number): string[] {
  if (input.length < 2 || overlapSize <= 0) return input

  const result = [...input]
  for (let i = 1; i < result.length; i++) {
    const previous = result[i - 1]
    const current = result[i]
    if (previous === undefined || current === undefined) {
      throw new Error('overlap: chunk index out of bounds')
    }
    const copyLength = Math.min(overlapSize, current.length)
    result[i - 1] = previous + current.slice(0, copyLength)
  }
  return result
}

/**
 * Char-level rebalancing across chunks. Order-preserving: takes characters
 * from the tail of an overfull chunk and prepends them (in order) to the
 * following underfull chunk, so `result.join('') === input.join('')`.
 */
export function rebalance(input: string[]): string[] {
  if (input.length < 2) return input

  const total = input.reduce((sum, s) => sum + s.length, 0)
  const target = Math.round(total / input.length)
  const builders = input.map((s) => ({ text: s }))

  let modified: boolean
  do {
    modified = false
    for (let i = 0; i < builders.length - 1; i++) {
      const current = builders[i]
      const next = builders[i + 1]
      if (current === undefined || next === undefined) continue
      if (current.text.length <= target || next.text.length >= target) continue
      next.text = current.text[current.text.length - 1] + next.text
      current.text = current.text.slice(0, -1)
      modified = true
    }
  } while (modified)

  return builders.map((b) => b.text)
}

/**
 * Line-level rebalancing across chunks: shifts whole lines between adjacent
 * chunks toward the mean chunk size. Two O(n) passes (forward, then backward).
 * Order-preserving: `result.join('\n') === input.join('\n')` minus any
 * chunks that became empty.
 */
export function rebalanceLines(chunks: string[]): string[] {
  if (chunks.length < 2) return chunks

  const target = Math.round(chunks.reduce((sum, c) => sum + c.length, 0) / chunks.length)
  const lines = chunks.map((chunk) => chunk.split('\n'))
  const size = (index: number): number => {
    const chunkLines = lines[index]
    return chunkLines === undefined ? 0 : chunkLines.join('\n').length
  }

  for (let i = 0; i < lines.length - 1; i++) {
    const current = lines[i]
    const next = lines[i + 1]
    if (current === undefined || next === undefined) continue
    while (size(i) > target && current.length > 1) {
      const lastLine = current.pop()
      if (lastLine === undefined) break
      next.unshift(lastLine)
    }
  }

  for (let i = lines.length - 1; i > 0; i--) {
    const current = lines[i]
    const previous = lines[i - 1]
    if (current === undefined || previous === undefined) continue
    while (size(i) < target && previous.length > 1) {
      const lastLine = previous.pop()
      if (lastLine === undefined) break
      current.unshift(lastLine)
    }
  }

  return lines.map((chunkLines) => chunkLines.join('\n')).filter((chunk) => chunk.length > 0)
}
