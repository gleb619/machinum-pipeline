import { describe, expect, it } from 'vitest'
import { createSseParser } from './sse-parser'

describe('sse frame parser', () => {
  it('parses id, event and data fields', () => {
    const parser = createSseParser()
    const frames = parser.push('id: 7\nevent: snapshot\ndata: {"a":1}\n\n')
    expect(frames).toEqual([{ id: '7', event: 'snapshot', data: '{"a":1}' }])
  })

  it('resumes a frame split across chunks', () => {
    const parser = createSseParser()
    expect(parser.push('id: 1\ndata: {"half')).toEqual([])
    expect(parser.push('":true}\n\n')).toEqual([{ id: '1', data: '{"half":true}' }])
  })

  it('ignores heartbeat comments and emits two frames from one chunk', () => {
    const parser = createSseParser()
    const frames = parser.push(': heartbeat\n\nid: 1\ndata: a\n\nid: 2\ndata: b\n\n')
    expect(frames.map((frame) => frame.id)).toEqual(['1', '2'])
  })

  it('joins multi-line data and normalises CRLF', () => {
    const parser = createSseParser()
    const frames = parser.push('id: 3\r\ndata: one\r\ndata: two\r\n\r\n')
    expect(frames).toEqual([{ id: '3', data: 'one\ntwo' }])
  })
})
