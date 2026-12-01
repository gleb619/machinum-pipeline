import {
  annotate,
  definePipeline,
  defineTool,
  isSecretRef,
  resolveVaultRef,
  useCase,
  withItem,
} from '@mt/core'
import '@mt/waypoint'

/**
 * PIPE 10 — secret backends, config-only and offline.
 *
 * `mt run` loads the vault (`MT_VAULT=./vault.secrets.json`) and resolves every `secrets:` /
 * `keepass:` / `vlt:` reference in memory before any tool runs. This pipe proves that happened:
 * it looks the entry up through `ctx.run.global.vault` and reports the entry name, provider and
 * the key LENGTH — never the key itself.
 *
 * The demo uses the built-in `secrets:` backend (pure `node:crypto`, no external binary); the same
 * pipeline works with KeePass/vlt when their refs are configured. See `vault.secrets.json`;
 * `tests/pipe10-secrets.test.ts` shows the `mt vault secrets-add` + run sequence. The result lands in
 * `chapters/secrets-demo.jsonl`.
 *
 * Which entry: `MT_DEMO_VAULT_REF`, else mt.json `settings["demo.vaultRef"]`, else
 * `vault://demo-secrets`.
 */
const DEFAULT_REF = 'vault://demo-secrets'

const revealKeyLength = defineTool<unknown, { entry: string; provider: string; keyLength: number }>(
  {
    name: 'pipe10-secrets',
    version: '1.0.0',
    description: 'Resolves a vault entry and reports its key length (never the key).',
    async invoke(env, ctx) {
      const setting = ctx.run.global.settings['demo.vaultRef']
      const ref =
        process.env.MT_DEMO_VAULT_REF ?? (typeof setting === 'string' ? setting : DEFAULT_REF)
      const vault = ctx.run.global.vault
      if (!vault) throw new Error('no vault loaded (set MT_VAULT=./vault.secrets.json)')
      const { entry, name } = resolveVaultRef(vault, ref)
      const key = entry.apiKey
      if (key === undefined || key === '') throw new Error(`entry "${name}" has no apiKey`)
      if (isSecretRef(key)) {
        throw new Error(`entry "${name}": ref was not resolved (is the backend disabled?)`)
      }
      const result = { entry: name, provider: entry.provider, keyLength: key.length }
      ctx.run.logger.info('secrets-demo', result)
      return withItem(env, result)
    },
  },
)

export default annotate(
  definePipeline({ id: 'pipe10-secrets' })
    .from('range://1..1')
    .use(revealKeyLength)
    .to('jsonl://./chapters/secrets-demo.jsonl'),
  useCase('UC073', { name: 'Choose a secret backend (secrets / KeePass / vlt)' }),
)
