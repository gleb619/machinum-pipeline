/** The slice of a writable stream `writeJsonLine` needs, so test doubles stay small. */
export interface LineSink {
  write(chunk: string, callback: (error?: Error | null) => void): unknown
  on(event: 'error', listener: (error: unknown) => void): unknown
  off(event: 'error', listener: (error: unknown) => void): unknown
}

/** A client that closes its read end makes the next write fail with `EPIPE`. */
export function isBrokenPipe(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'EPIPE'
  )
}

/**
 * Write one JSON line to `sink`.
 *
 * Resolves `false` when the sink failed with `EPIPE` — the reader is gone, so the caller should
 * stop writing. Any other failure rejects. Both failure shapes are covered: a synchronous throw
 * from `write` and an asynchronous `'error'` event on the stream.
 */
export function writeJsonLine(sink: LineSink, payload: unknown): Promise<boolean> {
  const line = `${JSON.stringify(payload)}\n`

  return new Promise<boolean>((resolve, reject) => {
    let settled = false

    const settle = (failure: Error | undefined): void => {
      if (settled) return
      settled = true
      sink.off('error', onError)
      if (failure === undefined) resolve(true)
      else if (isBrokenPipe(failure)) resolve(false)
      else reject(failure)
    }

    const onError = (error: unknown): void => {
      settle(error instanceof Error ? error : new Error('stream write failed'))
    }

    sink.on('error', onError)
    try {
      sink.write(line, (error) => settle(error ?? undefined))
    } catch (error) {
      settle(error instanceof Error ? error : new Error('stream write failed'))
    }
  })
}
