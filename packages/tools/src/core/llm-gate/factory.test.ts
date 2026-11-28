import { itemArg } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { createLlmGate, llmGate } from './factory.js'
import { mockLlmCall } from './mocks.js'

describe('createLlmGate declared args', () => {
  it('declares the item and the variables emit publishes on the generic gate', () => {
    const names = (llmGate.args ?? []).map((arg) => `${arg.target}:${arg.name}`)
    expect(names).toContain('item:item')
    expect(names).toContain('variable:llmUsage')
    expect(names).toContain('variable:llmGate')
  })

  it('keeps the declaration across a .with() slot override', () => {
    const args = [itemArg({ type: 'object', description: 'gate input' })]
    const gate = createLlmGate({ name: 'declaring-gate', args })
    expect(gate.args).toEqual(args)
    expect(gate.with({ call: mockLlmCall(['ok']) }).args).toEqual(args)
  })

  it('leaves args undeclared when the gate declares none', () => {
    expect(createLlmGate({ name: 'bare-gate' }).args).toBeUndefined()
  })
})
