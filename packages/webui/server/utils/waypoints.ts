/**
 * Static URI-scheme registry for the Waypoints screen (T377).
 *
 * `@mt/waypoint` is the source of truth and owns every registration; the webui does not import it
 * (import layers: webui -> core/plugins only). This table mirrors the schemes the package
 * registers, so `tests/api/waypoints.test.ts` always compares it against the built registry
 * (`packages/waypoint/dist`) and fails when that build is missing.
 */
import type { Lifecycle } from '@mt/core'
import {
  WAYPOINT_ALIASES_DOC,
  WAYPOINT_GIT_DOC,
  WAYPOINT_INDEX_DOC,
  WAYPOINT_PIPE01,
  WAYPOINT_PIPE02,
  WAYPOINT_PIPE04,
  WAYPOINT_PIPE05,
  WAYPOINT_PIPE13,
  WAYPOINT_REFERENCE_DOC,
  WAYPOINT_TRANSLATE,
} from '../constants.js'

export interface WaypointScheme {
  /** Bare scheme without `://`, e.g. `jsonl`. */
  scheme: string
  /** `WT###` annotation id (source and target may use different ids). */
  id: string
  /** Canonical `WAYPOINT_CATEGORIES` value. */
  category: string
  /** Source lifecycle; `null` for target-only schemes. */
  lifestyle: Lifecycle | null
  source: boolean
  target: boolean
  description: string
  example: string
  docs: string[]
  samples: string[]
}

function buffer(scheme: string, description: string, samples: string[] = []): WaypointScheme {
  return {
    scheme,
    id: 'WT015',
    category: 'buffer',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description,
    example: `${scheme}://default`,
    docs: [WAYPOINT_REFERENCE_DOC, WAYPOINT_INDEX_DOC],
    samples,
  }
}

export const WAYPOINT_SCHEMES: readonly WaypointScheme[] = [
  {
    scheme: 'batch',
    id: 'WT014',
    category: 'buffer',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description:
      'Scope-local child-side views of a batch subflow (group, members, return); valid only inside a batch child.',
    example: 'batch://group',
    docs: [WAYPOINT_REFERENCE_DOC, WAYPOINT_INDEX_DOC],
    samples: [WAYPOINT_PIPE01],
  },
  buffer(
    'batches',
    'Process-global, namespace-scoped package buffer for whole batches; the only entity buffer with a write-side target.',
  ),
  {
    scheme: 'book',
    id: 'WT016',
    category: 'storage',
    lifestyle: null,
    source: false,
    target: true,
    description:
      'Writes the assembled book: book.md plus book.json (TOC and warnings) from the book variable.',
    example: 'book://./out/book',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_TRANSLATE],
  },
  {
    scheme: 'chapter',
    id: 'WT018 / WT004',
    category: 'storage',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description:
      'Chapter-typed source and language-folder target (<dir>/<lang>/chapter<N>.md); the source stamps meta.chapterNum.',
    example: 'chapter://./en',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_TRANSLATE],
  },
  buffer(
    'chapters',
    'Typed entity buffer of chapter entities; normally a read side for the ladder.',
  ),
  buffer('chunks', 'Typed chunk buffer written by the chunks splitter and read by the body stage.'),
  {
    scheme: 'console',
    id: 'WT009',
    category: 'sink',
    lifestyle: null,
    source: false,
    target: true,
    description: 'Terminal sink: writes every envelope to stdout or stderr immediately.',
    example: 'console://?prefix=[preview] ',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE01],
  },
  {
    scheme: 'emit',
    id: 'WT017',
    category: 'events',
    lifestyle: null,
    source: false,
    target: true,
    description:
      'Publishes each envelope as a custom process-bus event; ?payload=item|items|envelope|meta.',
    example: 'emit://chapterReady',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE04],
  },
  {
    scheme: 'ephemeral',
    id: 'WT013',
    category: 'buffer',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description: 'Process-local in-memory buffer; the target clears its namespace on open.',
    example: 'ephemeral://default',
    docs: [WAYPOINT_REFERENCE_DOC, WAYPOINT_ALIASES_DOC],
    samples: [],
  },
  {
    scheme: 'events',
    id: 'WT010',
    category: 'events',
    lifestyle: 'long-lived',
    source: true,
    target: true,
    description:
      'Source subscribes to a custom or lifecycle bus channel (?only=, ?limit=, ?timeout=); target writes run-scoped lifecycle lines.',
    example: 'events://chapterReady',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE04],
  },
  {
    scheme: 'git',
    id: 'WT006',
    category: 'workspace',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description:
      'Git endpoints: worktree mode via ?via=<scheme> or in-place mode via ?inner=<endpoint>, with an optional scoped commit.',
    example: 'git://?via=md&branch=main',
    docs: [WAYPOINT_REFERENCE_DOC, WAYPOINT_GIT_DOC],
    samples: [WAYPOINT_PIPE13],
  },
  {
    scheme: 'hs',
    id: 'WT003',
    category: 'transport',
    lifestyle: 'long-lived',
    source: true,
    target: false,
    description: 'Long-lived HTTP POST endpoint that turns each request body into an envelope.',
    example: 'hs://localhost:9877/?count=3',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE02],
  },
  {
    scheme: 'http',
    id: 'WT003',
    category: 'transport',
    lifestyle: 'long-lived',
    source: true,
    target: true,
    description:
      'Source listens for HTTP POSTs; target sends one outbound HTTP request per envelope.',
    example: 'http://localhost:9877/',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE02],
  },
  {
    scheme: 'https',
    id: 'WT003',
    category: 'transport',
    lifestyle: null,
    source: false,
    target: true,
    description: 'Outbound HTTPS client target: one request per envelope.',
    example: 'https://example.com/ingest',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [],
  },
  {
    scheme: 'jsonl',
    id: 'WT001',
    category: 'storage',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description: 'JSONL file source (glob supported) and append-style JSONL target.',
    example: 'jsonl://./input/*.jsonl',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE01],
  },
  buffer('lines', 'Typed line buffer; ladder rung below paragraphs.'),
  {
    scheme: 'md',
    id: 'WT002',
    category: 'storage',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description:
      'Markdown file or directory source/target; source ?split= and target ?series=true use registered splitters.',
    example: 'md://./chapters/',
    docs: [WAYPOINT_REFERENCE_DOC, WAYPOINT_ALIASES_DOC],
    samples: [WAYPOINT_PIPE05],
  },
  {
    scheme: 'mem',
    id: 'WT013',
    category: 'buffer',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description: 'Alias of ephemeral:// for process-local in-memory buffers.',
    example: 'mem://default',
    docs: [WAYPOINT_REFERENCE_DOC, WAYPOINT_ALIASES_DOC],
    samples: [],
  },
  buffer('paragraphs', 'Typed paragraph buffer; ladder rung between chunks and lines.', [
    WAYPOINT_PIPE05,
  ]),
  {
    scheme: 'range',
    id: 'WT007',
    category: 'generator',
    lifestyle: 'resumable',
    source: true,
    target: false,
    description:
      'Integer generator from <start>..<end> with a ?step= magnitude and derived direction.',
    example: 'range://1..10',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE13],
  },
  {
    scheme: 'review',
    id: 'WT011',
    category: 'storage',
    lifestyle: null,
    source: false,
    target: true,
    description: 'Glossary pending-proposal review queue written as a markdown worksheet.',
    example: 'review://./out/review.md',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [],
  },
  {
    scheme: 'schema-doc',
    id: 'WT005',
    category: 'storage',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description:
      'Per-chapter schema-doc files: source reads chapter<N>.schema.md files, target writes one per chapter.',
    example: 'schema-doc://./docs/',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [],
  },
  buffer('tokens', 'Typed token buffer; alternate ladder branch next to words.'),
  {
    scheme: 'void',
    id: 'WT008',
    category: 'sink',
    lifestyle: null,
    source: false,
    target: true,
    description: 'Discards everything, like /dev/null.',
    example: 'void://',
    docs: [WAYPOINT_REFERENCE_DOC],
    samples: [WAYPOINT_PIPE01],
  },
  buffer('words', 'Typed word buffer; the deepest ladder rung.'),
]
