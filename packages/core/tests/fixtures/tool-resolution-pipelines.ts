import { definePipeline, defineTool, pipe } from '../../src/dsl.js'

const alphaTool = defineTool<unknown, unknown>({
  name: 'alphaTool',
  version: '1.0.0',
  description: 'Top-level tool.',
  invoke: async (ex) => ex,
})

const betaTool = defineTool<unknown, unknown>({
  name: 'betaTool',
  version: '1.0.0',
  description: 'Tool used only inside a nested subflow.',
  invoke: async (ex) => ex,
})

const gammaTool = defineTool<unknown, unknown>({
  name: 'gammaTool',
  version: '1.0.0',
  description: 'Tool reused by two pipelines.',
  invoke: async (ex) => ex,
})

/** Top-level tool step. */
export const topPipeline = definePipeline({ id: 'top' })
  .from('@tool-res-in')
  .use(alphaTool)
  .to('@tool-res-out')

/** Tool step reachable only through a nested subflow child. */
export const nestedPipeline = definePipeline({ id: 'nested' })
  .from('@tool-res-in')
  .subflow(pipe({ id: 'nested-child' }).use(betaTool))
  .to('@tool-res-out')

/** Same tool in two pipelines: an ambiguous name at the project level. */
export const dupA = definePipeline({ id: 'dup-a' })
  .from('@tool-res-in')
  .use(gammaTool)
  .to('@tool-res-out')

export const dupB = definePipeline({ id: 'dup-b' })
  .from('@tool-res-in')
  .use(gammaTool)
  .to('@tool-res-out')
