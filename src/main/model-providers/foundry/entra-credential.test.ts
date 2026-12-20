import { expect, it } from 'vitest'
import type { FoundryTokenIdentity } from './azure-cli-profile'
import { buildAzureCliTokenArgs } from './entra-credential'
import { FoundryEntraCache } from './entra-token-cache'

const scope = 'https://ai.azure.com/.default'
const base = {
  tenantId: 'd83c8ad5-3408-4e31-b996-b4037139c39b',
  subscriptionId: '95e8a482-693e-42a8-9034-d9ec8f501287',
  userFingerprint: 'profile-fingerprint'
}

it('passes either subscription or tenant selection to Azure CLI, never both', () => {
  const subscriptionArgs = buildAzureCliTokenArgs(scope, { ...base, kind: 'subscription' })
  const tenantArgs = buildAzureCliTokenArgs(scope, { ...base, kind: 'tenant' })
  const defaultArgs = buildAzureCliTokenArgs(scope, { ...base, kind: 'default' })

  expect(subscriptionArgs).toContain('--subscription')
  expect(subscriptionArgs).not.toContain('--tenant')
  expect(tenantArgs).toContain('--tenant')
  expect(tenantArgs).not.toContain('--subscription')
  expect(defaultArgs).not.toContain('--tenant')
  expect(defaultArgs).not.toContain('--subscription')
})

it('isolates cached tokens by revision, tenant, subscription, user and audience', async () => {
  const identities: FoundryTokenIdentity[] = []
  const cache = new FoundryEntraCache(async (_scope, _signal, identity) => {
    identities.push(identity)
    return { token: `memory-only-${identities.length}`, expiresAt: Date.now() + 90000 }
  })
  const signal = new AbortController().signal
  const first: FoundryTokenIdentity = { ...base, kind: 'subscription' }
  const second: FoundryTokenIdentity = {
    ...base,
    kind: 'subscription',
    subscriptionId: 'b98f2133-768b-479c-9e3b-8c295a115aad'
  }
  try {
    const firstToken = await cache.get('revision-a', scope, first, signal)
    expect(await cache.get('revision-a', scope, first, signal)).toBe(firstToken)
    await cache.get('revision-a', scope, second, signal)
    await cache.get('revision-b', scope, first, signal)
    await cache.get('revision-a', 'https://cognitiveservices.azure.com/.default', first, signal)
    expect(identities).toEqual([first, second, first, first])
  } finally {
    cache.clear()
  }
})
