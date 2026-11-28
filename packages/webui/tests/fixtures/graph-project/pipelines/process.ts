import { definePipeline, defineProcess, defineTool } from '@mt/core'
import type { Source, Target } from '@mt/core'

// Same instance-only setup as `basic.ts`: no URI scheme registry needed, so the graph route can
// import this fixture from any process.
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

const noop = defineTool<string, string>({
  name: 'noop',
  version: '1.0.0',
  description: 'Pass-through fixture tool',
  async invoke(exchange) {
    return exchange
  },
})

/** Boundary-only pipeline: source → target. */
export const pass = definePipeline({ id: 'proc-pass' }).from(input).to(output)

/** Pipeline with real work: source → tool → tap → target. */
export const work = definePipeline({ id: 'proc-work' })
  .from(input)
  .use(noop)
  .tap(() => undefined)
  .to(output)

export default defineProcess([pass, work], { id: 'proc' })
