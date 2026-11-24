import type {
  BalancedLineStrategyOptions,
  BalancedStrategyOptions,
  LineStrategyOptions,
  ParagraphStrategyOptions,
  SentenceStrategyOptions,
  TokenSplitStrategy,
  WhitespaceStrategyOptions,
} from '../types.js'
import { balanceText, overlap, rebalanceLines } from './balance.js'
import { splitSentenceUnits } from './units.js'
import {
  DEFAULT_CHUNK_TARGET,
  DEFAULT_LINE_MAX_TOKENS,
  DEFAULT_OVERLAP_CHARS,
  DEFAULT_SENTENCE_MAX_CHARS,
  heuristicTokenCount,
  splitLines,
} from './tokens.js'

function chunkUnits(
  units: string[],
  weigh: (unit: string) => number,
  budget: number,
  join: string,
): string[] {
  const chunks: string[] = []
  let current = ''
  let currentWeight = 0

  for (const unit of units) {
    const unitWeight = weigh(unit)
    if (currentWeight > 0 && currentWeight + unitWeight > budget) {
      chunks.push(current.trimEnd())
      current = unit
      currentWeight = unitWeight
    } else {
      current = current ? `${current}${join}${unit}` : unit
      currentWeight += unitWeight
    }
  }

  if (current.trim()) {
    chunks.push(current.trimEnd())
  }

  return chunks.length > 0 ? chunks : ['']
}

export function paragraphStrategy(options?: ParagraphStrategyOptions): TokenSplitStrategy {
  const { targetTokens = DEFAULT_CHUNK_TARGET, count = heuristicTokenCount } = options ?? {}

  return {
    name: 'paragraph',
    split(text: string): string[] {
      const paragraphs = text.split(/\n\n+/)
      const chunks: string[] = []
      let current = ''
      let currentTokens = 0

      for (const paragraph of paragraphs) {
        if (!paragraph.trim()) continue
        const paragraphTokens = count(paragraph)

        if (currentTokens > 0 && currentTokens + paragraphTokens > targetTokens) {
          chunks.push(current.trimEnd())
          current = paragraph
          currentTokens = paragraphTokens
        } else {
          current = current ? `${current}\n\n${paragraph}` : paragraph
          currentTokens += paragraphTokens
        }
      }

      if (current.trim()) {
        chunks.push(current.trimEnd())
      }

      return chunks.length > 0 ? chunks : [text]
    },
  }
}

export function lineStrategy(options?: LineStrategyOptions): TokenSplitStrategy {
  const { maxTokens = DEFAULT_LINE_MAX_TOKENS, count = heuristicTokenCount } = options ?? {}

  return {
    name: 'line',
    split(text: string): string[] {
      const lines = splitLines(text)
      return chunkUnits(
        lines.filter((line) => line.trim().length > 0),
        count,
        maxTokens,
        '\n',
      )
    },
  }
}

export function whitespaceStrategy(options?: WhitespaceStrategyOptions): TokenSplitStrategy {
  const { maxTokens = DEFAULT_LINE_MAX_TOKENS, count = heuristicTokenCount } = options ?? {}

  return {
    name: 'whitespace',
    split(text: string): string[] {
      const words = text
        .trim()
        .split(/\s+/)
        .filter((word) => word.length > 0)
      return chunkUnits(words, count, maxTokens, ' ')
    },
  }
}

export function sentenceStrategy(options?: SentenceStrategyOptions): TokenSplitStrategy {
  const { maxChars = DEFAULT_SENTENCE_MAX_CHARS } = options ?? {}

  return {
    name: 'sentence',
    split(text: string): string[] {
      if (!text.trim()) return [text]

      const chunks: string[] = []
      let current = ''
      for (const sentence of splitSentenceUnits(text)) {
        const separator = current ? ' ' : ''
        if (current.length + separator.length + sentence.length > maxChars) {
          if (current) chunks.push(current)
          current = sentence
        } else {
          current = current ? `${current}${separator}${sentence}` : sentence
        }
      }
      if (current) chunks.push(current)

      return chunks.length > 0 ? chunks : [text]
    },
  }
}

export function singleStrategy(): TokenSplitStrategy {
  return {
    name: 'single',
    split: (text: string) => [text],
  }
}

export function balancedStrategy(options?: BalancedStrategyOptions): TokenSplitStrategy {
  const {
    targetTokens = DEFAULT_CHUNK_TARGET,
    overlapChars = DEFAULT_OVERLAP_CHARS,
    count = heuristicTokenCount,
  } = options ?? {}

  return {
    name: 'balanced',
    split(text: string): string[] {
      const tokens = count(text)
      if (tokens <= targetTokens) return [text]

      const lineCount = splitLines(text).length
      const desiredChunks = Math.max(2, Math.ceil(tokens / targetTokens))
      const numChunks = Math.min(desiredChunks, lineCount)
      if (numChunks <= 1) return [text]

      let chunks = balanceText(text, numChunks)
      if (overlapChars > 0) {
        chunks = overlap(chunks, overlapChars)
      }
      return chunks
    },
  }
}

export function balancedLineStrategy(options?: BalancedLineStrategyOptions): TokenSplitStrategy {
  const {
    maxTokens = DEFAULT_LINE_MAX_TOKENS,
    overlapChars = DEFAULT_OVERLAP_CHARS,
    count = heuristicTokenCount,
  } = options ?? {}

  return {
    name: 'balanced-line',
    split(text: string): string[] {
      const lines = splitLines(text).filter((line) => line.trim().length > 0)
      const raw = chunkUnits(lines, count, maxTokens, '\n')
      let chunks = rebalanceLines(raw)
      if (overlapChars > 0) {
        chunks = overlap(chunks, overlapChars)
      }
      return chunks
    },
  }
}
