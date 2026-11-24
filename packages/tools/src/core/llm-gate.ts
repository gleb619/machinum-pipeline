/**
 * LLM gate: a composable tool with `prepare -> fit -> call -> parse -> emit` slots.
 *
 * Implementation lives in `./llm-gate/`; this module keeps the historical import path and
 * export surface.
 */
export type {
  GateInput,
  GateOutput,
  GateSlot,
  GateState,
  LlmGateOptions,
  MockAnswer,
  MockLlmCall,
  MockLlmClient,
  MockSource,
} from './llm-gate/types.js'
export { extractJson } from './llm-gate/helpers.js'
export {
  VAR_LLM_USAGE,
  llmCall,
  llmEmit,
  llmFit,
  llmParse,
  llmPrepare,
  runLlmCall,
} from './llm-gate/slots.js'
export { createLlmGate, llmGate } from './llm-gate/factory.js'
export { mockLlmCall, mockLlmClient } from './llm-gate/mocks.js'
