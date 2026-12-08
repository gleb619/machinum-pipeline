import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import {
  SECRETS_TIMEOUT_MESSAGE,
  type SecretBackendInfo,
  type SecretsInventory,
  fetchSecrets,
} from '../lib/secrets-api'
import VaultView from './VaultView.vue'

vi.mock('../lib/secrets-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/secrets-api')>()
  return { ...actual, fetchSecrets: vi.fn() }
})

const fetchSecretsMock = vi.mocked(fetchSecrets)

function backend(overrides: Partial<SecretBackendInfo> = {}): SecretBackendInfo {
  return {
    prefix: 'secrets:',
    label: 'Encrypted secrets store',
    description: 'Built-in AES-256-GCM store; references use secrets:<name>.',
    enabled: true,
    present: true,
    location: '~/.mt/secrets.json',
    keys: [],
    warning: null,
    ...overrides,
  }
}

function inventory(
  backends: SecretBackendInfo[],
  warnings: string[] = [],
  plaintext: SecretsInventory['plaintext'] = [],
): SecretsInventory {
  return { schemaVersion: 1, backends, plaintext, warnings }
}

beforeEach(() => {
  fetchSecretsMock.mockResolvedValue(inventory([backend()]))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('VaultView', () => {
  it('shows the loading string', () => {
    fetchSecretsMock.mockReturnValue(new Promise<SecretsInventory>(() => {}))
    const wrapper = mount(VaultView)
    expect(wrapper.get('[data-testid="vault-loading"]').text()).toContain(TEXT.loadingVault)
    wrapper.unmount()
  })

  it('shows the error with a Retry button that refetches', async () => {
    fetchSecretsMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(VaultView)
    await flushPromises()
    expect(wrapper.get('[data-testid="vault-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="vault-retry"]').trigger('click')
    await flushPromises()
    expect(fetchSecretsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="vault-backend-secrets"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the timeout error when the request stalls', async () => {
    fetchSecretsMock.mockRejectedValueOnce(new Error(SECRETS_TIMEOUT_MESSAGE))
    const wrapper = mount(VaultView)
    await flushPromises()

    expect(wrapper.get('[data-testid="vault-error"]').text()).toContain(SECRETS_TIMEOUT_MESSAGE)
    expect(wrapper.find('[data-testid="vault-loading"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the last good inventory when a refresh fails', async () => {
    fetchSecretsMock
      .mockResolvedValueOnce(
        inventory([backend({ keys: [{ name: 'openrouter', present: true, references: [] }] })]),
      )
      .mockRejectedValueOnce(new Error('refresh failed'))
    const wrapper = mount(VaultView)
    await flushPromises()

    await wrapper.get('[data-testid="vault-refresh"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="vault-error"]').text()).toContain('refresh failed')
    expect(wrapper.find('[data-testid="vault-key-secrets-openrouter"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows an explicit 0 keys line and the store path for an empty backend', async () => {
    fetchSecretsMock.mockResolvedValue(inventory([backend({ keys: [] })]))
    const wrapper = mount(VaultView)
    await flushPromises()

    expect(wrapper.get('[data-testid="vault-empty-secrets"]').text()).toBe(
      '0 keys · ~/.mt/secrets.json',
    )
    wrapper.unmount()
  })

  it('renders backend cards with key names, presence and config references', async () => {
    fetchSecretsMock.mockResolvedValue(
      inventory([
        backend({
          keys: [
            {
              name: 'openrouter',
              present: true,
              references: [{ file: '.mt/vault.json', path: 'entries.openrouter.apiKey' }],
            },
            {
              name: 'serve-token',
              present: false,
              references: [{ file: 'mt.json', path: 'serve.tokenRef' }],
            },
          ],
        }),
        backend({
          prefix: 'vlt:',
          label: 'vlt CLI',
          description: 'External vlt vault; references use vlt:<name>.',
          location: 'vlt (not found)',
          present: false,
          keys: [
            {
              name: 'vlt-key',
              present: null,
              references: [{ file: 'mt.json', path: 'remote.tokenRef' }],
            },
          ],
        }),
      ]),
    )
    const wrapper = mount(VaultView)
    await flushPromises()

    expect(wrapper.get('[data-testid="vault-count"]').text()).toBe('2 backends · 3 keys')
    const secrets = wrapper.get('[data-testid="vault-backend-secrets"]')
    expect(secrets.text()).toContain('Encrypted secrets store')
    expect(secrets.text()).toContain('~/.mt/secrets.json')
    expect(wrapper.get('[data-testid="vault-key-secrets-openrouter"]').text()).toContain(
      'openrouter',
    )
    expect(wrapper.get('[data-testid="vault-key-presence-secrets-openrouter"]').text()).toBe(
      'present',
    )
    expect(wrapper.get('[data-testid="vault-key-presence-secrets-serve-token"]').text()).toBe(
      'missing',
    )
    expect(wrapper.get('[data-testid="vault-ref-secrets-openrouter-0"]').text()).toBe(
      '.mt/vault.json · entries.openrouter.apiKey',
    )
    expect(wrapper.find('[data-testid="vault-ref-secrets-openrouter-0"] a').exists()).toBe(false)
    expect(
      wrapper.get('[data-testid="vault-ref-secrets-serve-token-0"] a').attributes('href'),
    ).toBe('#/file/mt.json')

    const vlt = wrapper.get('[data-testid="vault-backend-vlt"]')
    expect(vlt.text()).toContain('vlt (not found)')
    expect(wrapper.get('[data-testid="vault-key-presence-vlt-vlt-key"]').text()).toBe('unknown')
    wrapper.unmount()
  })

  it('warns when an env var disables a backend', async () => {
    fetchSecretsMock.mockResolvedValue(
      inventory([
        backend({
          enabled: false,
          present: true,
          warning: 'Disabled by MT_SECRETS=false.',
          keys: [{ name: 'api', present: null, references: [] }],
        }),
      ]),
    )
    const wrapper = mount(VaultView)
    await flushPromises()

    const warning = wrapper.get('[data-testid="vault-backend-warning-secrets"]')
    expect(warning.text()).toContain('Disabled by MT_SECRETS=false.')
    expect(wrapper.get('[data-testid="vault-backend-secrets"]').text()).toContain('disabled')
    wrapper.unmount()
  })

  it('lists plaintext vault fields and default-password warnings', async () => {
    fetchSecretsMock.mockResolvedValue(
      inventory(
        [backend()],
        ['mt: secrets store uses the built-in default password'],
        [
          { file: '.mt/vault.json', path: 'entries.local.apiKey' },
          { file: '.mt/vault.json', path: 'entries.pool.apiKeys[2]' },
        ],
      ),
    )
    const wrapper = mount(VaultView)
    await flushPromises()

    expect(wrapper.get('[data-testid="vault-warnings"]').text()).toContain(
      'built-in default password',
    )
    expect(wrapper.get('[data-testid="vault-plaintext"]').text()).toContain(
      'Plaintext keys are not protected',
    )
    expect(wrapper.get('[data-testid="vault-plaintext-0"]').text()).toBe(
      '.mt/vault.json · entries.local.apiKey',
    )
    expect(wrapper.get('[data-testid="vault-plaintext-1"]').text()).toBe(
      '.mt/vault.json · entries.pool.apiKeys[2]',
    )
    wrapper.unmount()
  })

  it('filters cards by key name or reference path', async () => {
    fetchSecretsMock.mockResolvedValue(
      inventory([
        backend({
          keys: [
            { name: 'alpha', present: true, references: [] },
            { name: 'beta', present: true, references: [] },
          ],
        }),
        backend({
          prefix: 'keepass:',
          label: 'KeePass database',
          description: 'KeePass .kdbx entries; references use keepass:<title|uuid>.',
          location: '~/.mt/secrets.kdbx',
          keys: [{ name: 'gamma', present: true, references: [] }],
        }),
      ]),
    )
    const wrapper = mount(VaultView)
    await flushPromises()

    await wrapper.get('[data-testid="vault-search"]').setValue('beta')
    expect(wrapper.find('[data-testid="vault-key-secrets-beta"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="vault-key-secrets-alpha"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="vault-backend-keepass"]').exists()).toBe(false)

    await wrapper.get('[data-testid="vault-search"]').setValue('nothing')
    expect(wrapper.get('[data-testid="vault-no-matches"]').text()).toContain('No matching keys')
    wrapper.unmount()
  })
})
