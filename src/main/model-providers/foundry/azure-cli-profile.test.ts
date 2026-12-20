import { afterEach, expect, it } from 'vitest'
import {
  buildFoundryIdentityOptions,
  invalidateFoundryIdentityCache,
  parseAzureCliAccounts,
  resolveFoundryTokenIdentity
} from './azure-cli-profile'

afterEach(() => {
  invalidateFoundryIdentityCache()
})

it('keeps Azure subscription and tenant identifiers out of identity choices', () => {
  const subscriptionId = '95e8a482-693e-42a8-9034-d9ec8f501287'
  const tenantId = 'd83c8ad5-3408-4e31-b996-b4037139c39b'
  const accounts = parseAzureCliAccounts(
    JSON.stringify([
      {
        id: subscriptionId,
        name: 'Development',
        tenantId,
        userName: 'dev@example.invalid',
        state: 'Enabled',
        isDefault: true
      },
      {
        id: 'b98f2133-768b-479c-9e3b-8c295a115aad',
        name: 'Disabled',
        tenantId,
        userName: 'dev@example.invalid',
        state: 'Disabled'
      },
      {
        id: 'e2644381-7486-44d1-8913-2d5327447971',
        name: 'No account fingerprint',
        tenantId,
        state: 'Enabled'
      }
    ])
  )

  const options = buildFoundryIdentityOptions(accounts)
  expect(options.subscriptions).toHaveLength(1)
  expect(options.subscriptions[0]?.label).toMatch(/Development$/)
  expect(options.tenants).toHaveLength(1)
  expect(JSON.stringify(options)).not.toContain(subscriptionId)
  expect(JSON.stringify(options)).not.toContain(tenantId)
  expect(JSON.stringify(options)).not.toContain('dev@example.invalid')
})

it('omits ambiguous same-subscription accounts and can offer tenant-only profile entries', () => {
  const subscriptionId = '95e8a482-693e-42a8-9034-d9ec8f501287'
  const tenantId = 'd83c8ad5-3408-4e31-b996-b4037139c39b'
  const accounts = parseAzureCliAccounts(
    JSON.stringify(
      ['first@example.invalid', 'second@example.invalid'].map((userName) => ({
        id: subscriptionId,
        name: 'Development',
        tenantId,
        userName,
        state: 'Enabled'
      }))
    )
  )

  expect(buildFoundryIdentityOptions(accounts).subscriptions).toEqual([])
  expect(buildFoundryIdentityOptions([], [tenantId]).tenants).toHaveLength(1)
  expect(JSON.stringify(buildFoundryIdentityOptions([], [tenantId]))).not.toContain(tenantId)
})

it('reuses and explicitly refreshes the default Azure CLI identity', async () => {
  const account = JSON.stringify({
    id: '95e8a482-693e-42a8-9034-d9ec8f501287',
    name: 'Development',
    tenantId: 'd83c8ad5-3408-4e31-b996-b4037139c39b',
    userName: 'dev@example.invalid',
    state: 'Enabled'
  })
  let calls = 0
  const runner = async () => {
    calls += 1
    return account
  }
  const signal = new AbortController().signal

  await resolveFoundryTokenIdentity(undefined, signal, runner)
  await resolveFoundryTokenIdentity(undefined, signal, runner)
  expect(calls).toBe(1)

  invalidateFoundryIdentityCache()
  await resolveFoundryTokenIdentity(undefined, signal, runner)
  expect(calls).toBe(2)
})
