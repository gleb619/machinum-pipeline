import { createHash } from 'node:crypto'
import { MAX_REQUEST_BYTES, type SyncManifestEntry } from '@mt/core'
import { authHeaders, endpoint, responseError } from './http.js'
import type { UploadFrame } from './types.js'

export function encodeFrames(frames: readonly UploadFrame[]): Buffer {
  const chunks: Buffer[] = []
  for (const frame of frames) {
    const body = frame.data ?? Buffer.alloc(0)
    const header = Buffer.from(
      JSON.stringify({
        path: frame.path,
        op: frame.op,
        size: body.length,
        sha256: frame.sha256,
      }),
      'utf8',
    )
    const length = Buffer.allocUnsafe(4)
    length.writeUInt32BE(header.length, 0)
    chunks.push(length, header, body)
  }
  return Buffer.concat(chunks)
}

/** Exported for tests and future clients; one buffer is one PUT request. */
export function encodeSyncFrames(
  frames: ReadonlyArray<{ path: string; op?: 'write' | 'delete'; data?: Buffer; sha256?: string }>,
): Buffer {
  return encodeFrames(
    frames.map((frame) => ({
      path: frame.path,
      op: frame.op ?? 'write',
      data: frame.data,
      sha256: frame.sha256,
    })),
  )
}

export function batches(frames: readonly UploadFrame[]): UploadFrame[][] {
  const result: UploadFrame[][] = []
  let current: UploadFrame[] = []
  let currentBytes = 0
  // Leave headroom for frame headers; the server also caps the declared Content-Length.
  const batchLimit = MAX_REQUEST_BYTES - 64 * 1024
  for (const frame of frames) {
    const size = frame.data?.length ?? 0
    if (size > batchLimit) throw new Error(`File exceeds request cap: ${frame.path}`)
    if (current.length > 0 && currentBytes + size > batchLimit) {
      result.push(current)
      current = []
      currentBytes = 0
    }
    current.push(frame)
    currentBytes += size
  }
  if (current.length > 0) result.push(current)
  return result
}

export async function uploadFrames(
  base: string,
  token: string | undefined,
  projectId: string,
  frames: readonly UploadFrame[],
): Promise<number> {
  let bytes = 0
  for (const batch of batches(frames)) {
    const body = encodeFrames(batch)
    const response = await fetch(endpoint(base, '/api/sync/files', { projectId }), {
      method: 'PUT',
      headers: {
        ...authHeaders(token),
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(body),
    })
    if (!response.ok) throw await responseError(response)
    bytes += batch.reduce((sum, frame) => sum + (frame.data?.length ?? 0), 0)
  }
  return bytes
}

export async function downloadFile(
  base: string,
  token: string | undefined,
  projectId: string,
  entry: SyncManifestEntry,
  scope: 'sources' | 'outputs',
  runId: string | undefined,
): Promise<Buffer> {
  const response = await fetch(
    endpoint(base, '/api/sync/files', {
      projectId,
      path: entry.path,
      scope,
      runId,
    }),
    { headers: authHeaders(token) },
  )
  if (!response.ok) throw await responseError(response)
  const body = Buffer.from(await response.arrayBuffer())
  if (body.length !== entry.size) {
    throw new Error(`Size mismatch for ${entry.path}: expected ${entry.size}, got ${body.length}`)
  }
  const actual = createHash('sha256').update(body).digest('hex')
  if (actual !== entry.sha256) {
    throw new Error(`Checksum mismatch for ${entry.path}`)
  }
  return body
}
