import type { VaultEntry } from '../types/vault.js'
import { loadVault } from '../vault.js'
import type { AgentConfigOptions, PiAgentModel, ResolvedAgentConfig } from './types.js'

/** Default vault entry name; `MT_AGENT_VAULT` overrides it. */
export const DEFAULT_AGENT_VAULT = 'agent'

/**
 * The agent endpoint cannot be resolved from the vault / options. Callers (the webui API)
 * map this to a 4xx: it is a configuration problem, never a server fault.
 */
export class AgentConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AgentConfigError'
  }
}

const PROVIDER_DEFAULT_MODEL: Record<string, string> = {
  ollama: 'deepseek-v4.1-flash:cloud',
  openrouter: 'openai/gpt-4o-mini',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5',
  router: 'openai/gpt-4o-mini',
  custom: 'gpt-4o-mini',
}

const PROVIDER_DEFAULT_BASE_URL: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value !== '' ? value : undefined
}

function baseUrlFor(
  entry: VaultEntry,
  env: Record<string, string | undefined>,
): string | undefined {
  if (entry.baseUrl) return entry.baseUrl
  if (entry.provider === 'ollama') return env.MT_OLLAMA_URL ?? 'http://localhost:11434/v1'
  if (entry.provider === 'router') {
    const root = env.MT_ROUTER_URL ?? 'http://localhost:7777'
    return root.endsWith('/v1') ? root : `${root.replace(/\/$/, '')}/v1`
  }
  return PROVIDER_DEFAULT_BASE_URL[entry.provider]
}

function modelFor(entry: VaultEntry, env: Record<string, string | undefined>): string | undefined {
  const providerEnv = entry.provider === 'ollama' ? nonEmpty(env.MT_OLLAMA_MODEL) : undefined
  return (
    providerEnv ?? entry.defaultModel ?? entry.models?.[0] ?? PROVIDER_DEFAULT_MODEL[entry.provider]
  )
}

function missingEntryMessage(name: string, available: string[]): string {
  const names = available.length > 0 ? available.join(', ') : '(none)'
  return `No vault entry "${name}" for the mt agent. Available entries: ${names}. Add one with \`mt vault add ${name} --provider ollama --base-url http://localhost:11434/v1\` or set MT_AGENT_VAULT to an existing entry.`
}

/**
 * Resolve the agent endpoint from the vault (entry `agent` by default).
 *
 * Precedence: explicit options → `MT_AGENT_VAULT` / `MT_AGENT_MODEL` → vault entry
 * defaults → provider defaults. A missing entry is an error naming the entry and how
 * to create it; secrets are never included in errors.
 */
export async function resolveAgentConfig(
  options: AgentConfigOptions,
): Promise<ResolvedAgentConfig> {
  const env = options.env ?? process.env
  const vaultName = options.vaultName ?? nonEmpty(env.MT_AGENT_VAULT) ?? DEFAULT_AGENT_VAULT
  // Resolve only the entry this agent uses: an unrelated broken ref elsewhere in the user
  // vault (e.g. `secrets:` without a provisioned store) must not fail the agent session.
  let vault: Awaited<ReturnType<typeof loadVault>>
  try {
    vault = await loadVault(options.cwd, env, { only: [vaultName] })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new AgentConfigError(`Vault entry "${vaultName}": ${detail}`)
  }
  const entry = Object.hasOwn(vault.entries, vaultName) ? vault.entries[vaultName] : undefined
  if (!entry) {
    throw new AgentConfigError(missingEntryMessage(vaultName, Object.keys(vault.entries)))
  }

  const modelId =
    options.model ??
    nonEmpty(env.MT_AGENT_MODEL) ??
    nonEmpty(env.MT_LLM_MODEL) ??
    modelFor(entry, env)
  if (!modelId) {
    throw new AgentConfigError(
      `Vault entry "${vaultName}" has no model. Set defaultModel/models on the entry or MT_AGENT_MODEL.`,
    )
  }
  if (entry.models && !entry.models.includes(modelId)) {
    throw new AgentConfigError(
      `Model "${modelId}" is not listed for vault entry "${vaultName}". Available models: ${
        entry.models.join(', ') || '(none)'
      }`,
    )
  }

  const baseUrl = baseUrlFor(entry, env)
  if (!baseUrl) {
    throw new AgentConfigError(
      `Vault entry "${vaultName}" (provider ${entry.provider}) has no baseUrl. Set baseUrl on the entry or MT_OLLAMA_URL / MT_ROUTER_URL.`,
    )
  }

  const apiKey = nonEmpty(entry.apiKey) ?? nonEmpty(entry.apiKeys?.[0])
  const model: PiAgentModel = {
    id: modelId,
    name: `${modelId} (${entry.provider})`,
    api: entry.provider === 'anthropic' ? 'anthropic-messages' : 'openai-completions',
    provider: entry.provider,
    baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 131_072,
    maxTokens: 8192,
  }

  return {
    vaultName,
    provider: entry.provider,
    baseUrl,
    model,
    ...(apiKey === undefined ? {} : { apiKey }),
    dummyApiKey: apiKey === undefined,
  }
}
