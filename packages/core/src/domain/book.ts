import type { BookInit, ChapterMetaInit } from './types.js'

/**
 * Mutable chapter metadata. Values are plain and directly assignable; the
 * helpers (`set` / `patch` / `get` / `has`) are the active-record seam for
 * pipeline code:
 *
 *   chapter.meta.url = 'https://…'
 *   chapter.meta.set('index', 3)
 */
export class ChapterMeta implements ChapterMetaInit {
  bookId: string
  url?: string
  index?: number

  constructor(init: ChapterMetaInit) {
    this.bookId = init.bookId
    if (init.url !== undefined) this.url = init.url
    if (init.index !== undefined) this.index = init.index
  }

  /** Read one metadata value. */
  get<K extends keyof ChapterMetaInit>(key: K): ChapterMetaInit[K] {
    return this[key]
  }

  /** True when the key exists and is not `undefined`. */
  has<K extends keyof ChapterMetaInit>(key: K): boolean {
    return this[key] !== undefined
  }

  /** Set one metadata value; `undefined` removes it. Returns `this` for chaining. */
  set<K extends keyof ChapterMetaInit>(key: K, value: ChapterMetaInit[K] | undefined): this {
    if (value === undefined) {
      Reflect.deleteProperty(this, key)
    } else {
      ;(this as unknown as Record<string, unknown>)[key] = value
    }
    return this
  }

  /** Merge a partial metadata block. Returns `this` for chaining. */
  patch(partial: Partial<ChapterMetaInit>): this {
    for (const [key, value] of Object.entries(partial)) {
      this.set(key as keyof ChapterMetaInit, value as never)
    }
    return this
  }

  /** Plain wire-shape snapshot. */
  toObject(): ChapterMetaInit {
    const meta: ChapterMetaInit = { bookId: this.bookId }
    if (this.url !== undefined) meta.url = this.url
    if (this.index !== undefined) meta.index = this.index
    return meta
  }
}

/**
 * Book — top-level domain entity. Fields mirror the Java `machinum.book.Book`
 * record; metadata helpers (`get` / `set` / `patchMeta`) mutate values in place
 * so pipeline code can adjust them without rebuilding the object.
 */
export class Book
  implements Required<Omit<BookInit, 'description' | 'jsonlFileLink' | 'jsonlFileData'>>
{
  id: string
  uniqueId: string
  ruName: string
  enName: string
  originName: string
  link: string
  linkText: string
  type: string
  genre: string[]
  tags: string[]
  year: number
  chapters: number
  author: string
  description?: string
  imageId: string
  imageData: string
  originImageId: string
  jsonlFileLink?: string
  jsonlFileData?: string
  createdAt: string
  updatedAt: string

  constructor(init: BookInit = {}) {
    const now = new Date().toISOString()
    this.id = init.id ?? ''
    this.uniqueId = init.uniqueId ?? ''
    this.ruName = init.ruName ?? ''
    this.enName = init.enName ?? ''
    this.originName = init.originName ?? ''
    this.link = init.link ?? ''
    this.linkText = init.linkText ?? ''
    this.type = init.type ?? ''
    this.genre = [...(init.genre ?? [])]
    this.tags = [...(init.tags ?? [])]
    this.year = init.year ?? 0
    this.chapters = init.chapters ?? 0
    this.author = init.author ?? ''
    if (init.description !== undefined) this.description = init.description
    this.imageId = init.imageId ?? ''
    this.imageData = init.imageData ?? ''
    this.originImageId = init.originImageId ?? ''
    if (init.jsonlFileLink !== undefined) this.jsonlFileLink = init.jsonlFileLink
    if (init.jsonlFileData !== undefined) this.jsonlFileData = init.jsonlFileData
    this.createdAt = init.createdAt ?? now
    this.updatedAt = init.updatedAt ?? now
  }

  /** Read one field. */
  get<K extends keyof BookInit>(key: K): BookInit[K] {
    return this[key as keyof this] as BookInit[K]
  }

  /** Set one field; `undefined` removes optional fields. Returns `this` for chaining. */
  set<K extends keyof BookInit>(key: K, value: BookInit[K]): this {
    if (value === undefined) {
      Reflect.deleteProperty(this, key)
    } else if (key === 'genre' || key === 'tags') {
      ;(this as unknown as Record<string, unknown>)[key] = [...(value as string[])]
    } else {
      ;(this as unknown as Record<string, unknown>)[key] = value
    }
    return this
  }

  /** Merge a partial book; returns `this` for chaining. */
  patch(partial: Partial<BookInit>): this {
    for (const [key, value] of Object.entries(partial)) {
      this.set(key as keyof BookInit, value as never)
    }
    return this
  }

  /** Metadata fields (everything except the identity `id`). */
  getMeta(): Omit<BookInit, 'id'> {
    const { id: _id, ...meta } = this
    return meta
  }

  /** Merge metadata fields (everything except `id`). Returns `this` for chaining. */
  patchMeta(partial: Omit<BookInit, 'id'>): this {
    return this.patch(partial)
  }

  /** Plain wire-shape snapshot. */
  toObject(): BookInit {
    return { ...this }
  }
}
