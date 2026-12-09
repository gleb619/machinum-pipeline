export type InlineKind = 'text' | 'strong' | 'code' | 'link'

export interface InlineToken {
  kind: InlineKind
  text: string
  href?: string
}

export interface HeadingBlock {
  kind: 'heading'
  level: 1 | 2 | 3
  tokens: InlineToken[]
}

export interface ParagraphBlock {
  kind: 'paragraph'
  tokens: InlineToken[]
}

export interface ListBlock {
  kind: 'list'
  items: Array<{ depth: number; tokens: InlineToken[] }>
}

export interface CodeBlock {
  kind: 'code'
  text: string
}

export interface TableBlock {
  kind: 'table'
  headers: InlineToken[][]
  rows: InlineToken[][][]
}

export interface BlockquoteBlock {
  kind: 'blockquote'
  blocks: Block[]
}

export interface RuleBlock {
  kind: 'rule'
}

export type Block =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | CodeBlock
  | TableBlock
  | BlockquoteBlock
  | RuleBlock

const FENCE = /^\s*(`{3,})([^`]*)$/
const HEADING = /^(#{1,3})\s+(.*)$/
const LIST_ITEM = /^(\s*)-\s+(.*)$/
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const BLOCKQUOTE = /^\s*>/
const LINK = /^\[([^\]\n]+)\]\(([^)\n]*)\)$/
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/
const DELIMITER_CELL = /^:?-+:?$/

export function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (line.trim() === '') {
      index += 1
      continue
    }

    const fence = FENCE.exec(line)
    if (fence) {
      const marker = fence[1] ?? '```'
      const close = new RegExp(`^\\s*\`{${marker.length},}\\s*$`)
      const code: string[] = []
      index += 1
      while (index < lines.length && !close.test(lines[index] ?? '')) {
        code.push(lines[index] ?? '')
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      const level = (heading[1]?.length ?? 1) as 1 | 2 | 3
      blocks.push({ kind: 'heading', level, tokens: parseInline(heading[2] ?? '') })
      index += 1
      continue
    }

    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' })
      index += 1
      continue
    }

    if (BLOCKQUOTE.test(line)) {
      const quoted: string[] = []
      while (index < lines.length && BLOCKQUOTE.test(lines[index] ?? '')) {
        quoted.push((lines[index] ?? '').replace(/^\s*>\s?/, ''))
        index += 1
      }
      blocks.push({ kind: 'blockquote', blocks: parseMarkdown(quoted.join('\n')) })
      continue
    }

    if (isTableStart(lines, index)) {
      const headers = splitTableRow(line).map(parseInline)
      index += 2
      const rows: InlineToken[][][] = []
      while (index < lines.length) {
        const row = lines[index] ?? ''
        if (row.trim() === '' || !row.includes('|')) break
        const cells = splitTableRow(row)
        rows.push(headers.map((_, cellIndex) => parseInline(cells[cellIndex] ?? '')))
        index += 1
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }

    if (LIST_ITEM.test(line)) {
      const items: ListBlock['items'] = []
      while (index < lines.length) {
        const item = LIST_ITEM.exec(lines[index] ?? '')
        if (!item) break
        const indent = (item[1] ?? '').replace(/\t/g, '  ').length
        items.push({
          depth: Math.floor(indent / 2),
          tokens: parseInline(item[2] ?? ''),
        })
        index += 1
      }
      blocks.push({ kind: 'list', items })
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length && !startsBlock(lines, index)) {
      paragraph.push(lines[index] ?? '')
      index += 1
    }
    blocks.push({ kind: 'paragraph', tokens: parseInline(paragraph.join('\n')) })
  }

  return blocks
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index] ?? ''
  return (
    line.trim() === '' ||
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    BLOCKQUOTE.test(line) ||
    LIST_ITEM.test(line) ||
    isTableStart(lines, index)
  )
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? ''
  const next = lines[index + 1]
  return line.includes('|') && next !== undefined && next.includes('|') && isTableDelimiter(next)
}

function isTableDelimiter(line: string): boolean {
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell))
}

function splitTableRow(line: string): string[] {
  const cells: string[] = []
  let current = ''
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? ''
    if (char === '\\' && line[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (char === '|') {
      cells.push(current)
      current = ''
      continue
    }
    current += char
  }
  cells.push(current)

  if (cells.length > 0 && (cells[0] ?? '').trim() === '') cells.shift()
  if (cells.length > 0 && (cells[cells.length - 1] ?? '').trim() === '') cells.pop()
  return cells.map((cell) => cell.trim())
}

export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  const pattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\n]*\))/g
  let cursor = 0

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > cursor) tokens.push({ kind: 'text', text: text.slice(cursor, start) })
    const value = match[0]
    if (value.startsWith('**')) {
      tokens.push({ kind: 'strong', text: value.slice(2, -2) })
    } else if (value.startsWith('`')) {
      tokens.push({ kind: 'code', text: value.slice(1, -1) })
    } else {
      tokens.push(linkToken(value))
    }
    cursor = start + value.length
  }

  if (cursor < text.length) tokens.push({ kind: 'text', text: text.slice(cursor) })
  return tokens
}

function linkToken(value: string): InlineToken {
  const match = LINK.exec(value)
  const label = match?.[1] ?? value
  const target = match?.[2] ?? ''
  const href = safeHref(target)
  return href === null ? { kind: 'text', text: value } : { kind: 'link', text: label, href }
}

function safeHref(target: string): string | null {
  const value = target.trim()
  if (value === '') return null
  const scheme = SCHEME.exec(value)
  if (scheme === null) return value
  const name = (scheme[1] ?? '').toLowerCase()
  return name === 'http' || name === 'https' ? value : null
}
