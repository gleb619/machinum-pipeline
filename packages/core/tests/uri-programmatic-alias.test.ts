import { describe, expect, it } from 'vitest'
import { annotationOf } from '../src/annotation.js'
import type { BufferWriter, Source, Splitter, Target } from '../src/types.js'
import type { Settings } from '../src/types.js'
import { UriRegistry, registry } from '../src/uri.js'
import {
  defineSchemeAlias,
  defineWaypointAlias,
  listWaypointAliases,
  resolveWaypointAlias,
} from '../src/waypoint-aliases.js'

function makeRegistry(): UriRegistry {
  const r = new UriRegistry()
  const sourceFactory = (uri: { raw: string }): Source<unknown> => ({
    uri: uri.raw,
    lifestyle: 'resumable',
    async *start() {
      yield { item: uri.raw, meta: {} }
    },
  })
  const targetFactory = (uri: { raw: string }): Target<unknown> => ({
    uri: uri.raw,
    async open() {},
    async write() {},
    async close() {},
  })
  r.registerSource('md', sourceFactory)
  r.registerTarget('md', targetFactory)
  r.registerSource('jsonl', sourceFactory)
  r.registerTarget('jsonl', targetFactory)
  r.registerSource('ephemeral', sourceFactory)
  r.registerTarget('ephemeral', targetFactory)
  return r
}

const settingsWith = (uris: Record<string, string>): Settings => ({ uris })

describe('registerUriAlias', () => {
  it('resolves a code-registered alias through expandAliases and endpoint lookups', () => {
    const r = makeRegistry()
    const entry = r.registerUriAlias('@en', 'md://./chapters/en', 'English chapters')

    expect(entry).toEqual({
      alias: 'en',
      target: 'md://./chapters/en',
      description: 'English chapters',
    })
    expect(r.expandAliases('@en', {})).toBe('md://./chapters/en')
    expect(r.resolveSource('@en', {}).uri).toBe('md://./chapters/en')
    expect(r.resolveTarget('@en', {}).uri).toBe('md://./chapters/en')
    expect(r.hasUriAlias('@en')).toBe(true)
    expect(r.hasUriAlias('en')).toBe(true)
    expect(r.uriAliasEntry('en')?.target).toBe('md://./chapters/en')
    expect(r.resolveUriAlias('@en')).toBe('md://./chapters/en')
    expect(r.listUriAliases()).toEqual([entry])
  })

  it('lets mt.json settings override a code-registered alias', () => {
    const r = makeRegistry()
    r.registerUriAlias('svc', 'md://./code')
    expect(r.expandAliases('@svc', {})).toBe('md://./code')
    expect(r.expandAliases('@svc', settingsWith({ svc: 'jsonl://./settings' }))).toBe(
      'jsonl://./settings',
    )
  })

  it('resolves chains through code-registered aliases', () => {
    const r = makeRegistry()
    r.registerUriAlias('a', '@b')
    r.registerUriAlias('b', 'md://./out')
    expect(r.expandAliases('@a', {})).toBe('md://./out')
  })

  it('is idempotent for the same target and rejects a conflicting target', () => {
    const r = makeRegistry()
    r.registerUriAlias('en', 'md://./a')
    expect(() => r.registerUriAlias('@en', 'md://./a')).not.toThrow()
    expect(() => r.registerUriAlias('en', 'md://./b')).toThrow(
      /already registered for 'md:\/\/\.\/a'; refusing to replace it with 'md:\/\/\.\/b'/,
    )
  })

  it('rejects invalid names', () => {
    const r = makeRegistry()
    for (const name of ['', '   ', 'a b', '#x', 'a://b', 'a/b']) {
      expect(() => r.registerUriAlias(name, 'md://./x')).toThrow(/Invalid waypoint alias/)
    }
  })

  it('rejects invalid targets', () => {
    const r = makeRegistry()
    expect(() => r.registerUriAlias('bad', 'not a uri')).toThrow(
      /Waypoint alias 'bad' target is not a URI: 'not a uri'/,
    )
    expect(() => r.registerUriAlias('bad', '   ')).toThrow(/non-empty URI string/)
    expect(() => r.registerUriAlias('bad', '@bad name')).toThrow(/not a valid alias reference/)
  })

  it('unknown aliases name both mt.json and defineWaypointAlias', () => {
    const r = makeRegistry()
    expect(() => r.expandAliases('@nope', {})).toThrow(/Unknown URI alias '@nope'.*mt\.json/s)
    expect(() => r.expandAliases('@nope', {})).toThrow(
      /Unknown URI alias '@nope'.*defineWaypointAlias/s,
    )
  })
})

describe('registerSchemeAlias', () => {
  it('resolves source and target through an alias scheme', () => {
    const r = makeRegistry()
    r.registerSchemeAlias('mem://', 'EPHEMERAL://')
    expect(r.resolveSource('mem://buf', {}).uri).toBe('mem://buf')
    expect(r.resolveTarget('mem://buf', {}).uri).toBe('mem://buf')
    expect(r.hasSource('mem')).toBe(true)
    expect(r.hasTarget('mem')).toBe(true)
    expect(r.getSourceFactory('mem')).toBe(r.getSourceFactory('ephemeral'))
    expect(r.getTargetFactory('mem')).toBe(r.getTargetFactory('ephemeral'))
    expect(r.resolveSchemeAlias('MEM')).toBe('ephemeral')
    expect(r.aliasesOf('ephemeral')).toEqual(['mem'])
    expect(r.listSchemeAliases()).toEqual([{ alias: 'mem', target: 'ephemeral' }])
  })

  it('follows alias-to-alias chains and reports only direct aliases', () => {
    const r = makeRegistry()
    r.registerSchemeAlias('mem', 'ephemeral')
    r.registerSchemeAlias('short', 'mem')
    expect(r.resolveSchemeAlias('short')).toBe('ephemeral')
    expect(r.aliasesOf('ephemeral')).toEqual(['mem'])
    expect(r.aliasesOf('mem')).toEqual(['short'])
    expect(r.hasSource('short')).toBe(true)
  })

  it('is idempotent for the same target and rejects a conflicting target', () => {
    const r = makeRegistry()
    r.registerSchemeAlias('mem', 'ephemeral')
    expect(() => r.registerSchemeAlias('mem', 'ephemeral')).not.toThrow()
    expect(() => r.registerSchemeAlias('mem', 'md')).toThrow(
      /Scheme alias 'mem' already registered for 'ephemeral'; refusing to replace it with 'md'/,
    )
  })

  it('rejects an alias name that collides with a registered scheme', () => {
    const r = makeRegistry()
    expect(() => r.registerSchemeAlias('md', 'ephemeral')).toThrow(
      /collides with an already registered scheme/,
    )
  })

  it('keeps same-target registration idempotent after the alias scheme is registered', () => {
    const r = makeRegistry()
    r.registerSchemeAlias('mem', 'ephemeral')
    r.registerSource('mem', (uri) => ({
      uri: uri.raw,
      lifestyle: 'resumable',
      async *start() {
        yield { item: uri.raw, meta: {} }
      },
    }))
    expect(() => r.registerSchemeAlias('mem', 'ephemeral')).not.toThrow()
    expect(r.resolveSchemeAlias('mem')).toBe('ephemeral')
  })

  it('rejects invalid names and self-aliases', () => {
    const r = makeRegistry()
    expect(() => r.registerSchemeAlias('1bad', 'ephemeral')).toThrow(/Invalid scheme alias/)
    expect(() => r.registerSchemeAlias('ok', '1bad')).toThrow(/Invalid canonical scheme/)
    expect(() => r.registerSchemeAlias('self', 'self')).toThrow(/cannot point at itself/)
  })

  it('rejects cycles eagerly', () => {
    const r = makeRegistry()
    r.registerSchemeAlias('a', 'b')
    expect(() => r.registerSchemeAlias('b', 'a')).toThrow(/Circular scheme alias: b -> a -> b/)
  })

  it('leaves unknown schemes unchanged and still errors on lookup', () => {
    const r = makeRegistry()
    expect(r.resolveSchemeAlias('nope')).toBe('nope')
    expect(r.hasSource('nope')).toBe(false)
    expect(() => r.resolveSource('nope://./x', {})).toThrow(/No source registered for scheme: nope/)
  })

  it('canonicalizes splitter lookups', () => {
    const r = makeRegistry()
    const splitter: Splitter<unknown> = { name: 'paragraphs', split: () => [] }
    r.registerSplitter('paragraphs', splitter)
    r.registerSchemeAlias('paras', 'paragraphs')
    expect(r.splitterScheme('paras://ladder')).toBe('paragraphs')
    expect(r.splitterScheme('#paras')).toBe('paragraphs')
    expect(r.hasSplitter('paras')).toBe(true)
    expect(r.resolveSplitter('paras://ladder')).toBe(splitter)
  })

  it('canonicalizes buffer-writer lookups', () => {
    const r = makeRegistry()
    const writer: BufferWriter = { reset() {}, append() {} }
    r.registerBufferWriter('chunks', () => writer)
    r.registerSchemeAlias('chunk', 'chunks')
    expect(r.hasBufferWriter('chunk')).toBe(true)
    expect(r.resolveBufferWriter('chunk', 'ns')).toBe(writer)
  })
})

describe('programmatic builders', () => {
  it('registers and resolves a waypoint alias on the global registry', () => {
    const target = defineWaypointAlias('@p-test')
      .to('jsonl://./x')
      .describe('test alias')
      .register()
    expect(target).toBe('jsonl://./x')
    expect(registry.expandAliases('@p-test', {})).toBe('jsonl://./x')
    expect(resolveWaypointAlias('p-test')).toBe('jsonl://./x')
    expect(listWaypointAliases()).toContainEqual({
      alias: 'p-test',
      target: 'jsonl://./x',
      description: 'test alias',
    })
  })

  it('chains builders through resolveWaypointAlias', () => {
    defineWaypointAlias('@p-chain-b').to('md://./chain').register()
    defineWaypointAlias('@p-chain-a').to('@p-chain-b').register()
    expect(resolveWaypointAlias('p-chain-a')).toBe('@p-chain-b')
    expect(registry.expandAliases('@p-chain-a', {})).toBe('md://./chain')
  })

  it('throws when .to() is missing', () => {
    expect(() => defineWaypointAlias('@p-missing').register()).toThrow(/has no target/)
    expect(() => defineSchemeAlias('p-missing-scheme').register()).toThrow(
      /has no canonical target/,
    )
  })

  it('annotates the alias builders with use case UC085', () => {
    expect(annotationOf(defineWaypointAlias, 'useCase')?.id).toBe('UC085')
    expect(annotationOf(defineSchemeAlias, 'useCase')?.id).toBe('UC085')
  })

  it('registers a scheme alias on the global registry', () => {
    const canonical = defineSchemeAlias('p-alias')
      .to('p-canonical')
      .describe('test scheme alias')
      .register()
    expect(canonical).toBe('p-canonical')
    expect(registry.resolveSchemeAlias('p-alias')).toBe('p-canonical')
    expect(registry.aliasesOf('p-canonical')).toContain('p-alias')
  })
})
