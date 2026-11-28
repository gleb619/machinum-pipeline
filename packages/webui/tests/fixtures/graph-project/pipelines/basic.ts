import { definePipeline } from '@mt/core'
import type { Source, Target } from '@mt/core'

// Instances instead of URI strings: the fixture needs no registered scheme, so the graph route can
// import it in any process (the UI never imports `@mt/waypoint`).
const input: Source<string> = {
  uri: 'mock://in',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'one' }
  },
}

const output: Target<string> = {
  uri: 'mock://out',
  async open() {},
  async write() {},
  async close() {},
}

export default definePipeline({ id: 'basic' })
  .from(input)
  .flatMap(async (exchange) => [exchange])
  .tap(() => undefined)
  .to(output)
