import { definePipeline, defineProcess, defineTool, pipe } from '../../src/dsl.js'

const echo = defineTool<unknown, unknown>({
  name: 'locEcho',
  version: '1.0.0',
  description: 'Returns the exchange unchanged.',
  invoke: async (ex) => ex,
})

/** Parent pipeline: source → tap → tool → subflow(child) → target. */
export const locPipeline = definePipeline({ id: 'loc-parent' })
  .from('@loc-in')
  .tap(() => {})
  .use(echo)
  .subflow(
    pipe({ id: 'loc-child' })
      .tap(() => {})
      .use(echo),
  )
  .to('@loc-out')

/** Standalone child used inside a process so its steps keep their own locations. */
export const locProcessChild = definePipeline({ id: 'loc-process-child' })
  .from('@loc-process-in')
  .use(echo)
  .to('@loc-process-out')

export const locProcess = defineProcess([locPipeline, locProcessChild], { id: 'loc-process' })
