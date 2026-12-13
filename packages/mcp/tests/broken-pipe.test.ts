import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { type LineSink, isBrokenPipe, writeJsonLine } from '../src/broken-pipe.js'

function codedError(code: string): Error {
  return Object.assign(new Error(`write ${code}`), { code })
}

class FakeSink extends EventEmitter implements LineSink {
  readonly chunks: string[] = []

  onWrite: (sink: FakeSink, callback: (error?: Error | null) => void) => void = (_sink, callback) =>
    callback()

  write(chunk: string, callback: (error?: Error | null) => void): boolean {
    this.chunks.push(chunk)
    this.onWrite(this, callback)
    return true
  }
}

describe('isBrokenPipe', () => {
  it('recognises an EPIPE error', () => {
    expect(isBrokenPipe(codedError('EPIPE'))).toBe(true)
  })

  it('rejects other error codes and non-errors', () => {
    expect(isBrokenPipe(codedError('EIO'))).toBe(false)
    expect(isBrokenPipe(undefined)).toBe(false)
    expect(isBrokenPipe('EPIPE')).toBe(false)
  })
})

describe('writeJsonLine', () => {
  it('writes one JSON line and resolves true', async () => {
    const sink = new FakeSink()

    await expect(writeJsonLine(sink, { jsonrpc: '2.0', id: 1 })).resolves.toBe(true)
    expect(sink.chunks).toEqual(['{"jsonrpc":"2.0","id":1}\n'])
  })

  it('returns false when write throws EPIPE synchronously', async () => {
    const sink = new FakeSink()
    sink.onWrite = () => {
      throw codedError('EPIPE')
    }

    await expect(writeJsonLine(sink, { id: 1 })).resolves.toBe(false)
  })

  it('returns false when the stream emits EPIPE asynchronously', async () => {
    const sink = new FakeSink()
    sink.onWrite = (stream) => {
      queueMicrotask(() => stream.emit('error', codedError('EPIPE')))
    }

    await expect(writeJsonLine(sink, { id: 1 })).resolves.toBe(false)
  })

  it('rethrows a non-EPIPE write failure', async () => {
    const sink = new FakeSink()
    sink.onWrite = (_stream, callback) => callback(codedError('EIO'))

    await expect(writeJsonLine(sink, { id: 1 })).rejects.toMatchObject({ code: 'EIO' })
  })
})
