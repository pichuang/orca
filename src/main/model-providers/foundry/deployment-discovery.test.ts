import { expect, it } from 'vitest'
import { validateArmNextLink } from './foundry-arm-rest'
import { FoundryDiscoveryError } from './foundry-discovery-error'
import { getFoundryArmToken } from './foundry-discovery-azure-cli'
import { parseFoundryAccount } from './deployment-discovery'

const expectedPath = '/subscriptions/subscription-id/providers/Microsoft.CognitiveServices/accounts'
const apiVersion = '2025-06-01'

it('discovers the Foundry endpoint when the primary account endpoint is unsupported', () => {
  const account = {
    id: '/subscriptions/example/resourceGroups/group/providers/Microsoft.CognitiveServices/accounts/account',
    name: 'account',
    properties: {
      endpoint: 'https://account.cognitiveservices.azure.com/',
      endpoints: { 'AI Foundry API': 'https://account.services.ai.azure.com/' },
      disableLocalAuth: true
    }
  }
  expect(parseFoundryAccount(account, 'example')).toMatchObject({
    endpoint: 'https://account.services.ai.azure.com',
    disableLocalAuth: true
  })
  expect(
    parseFoundryAccount(
      {
        ...account,
        properties: {
          ...account.properties,
          endpoints: { 'AI Foundry API': 'https://attacker.example/' }
        }
      },
      'example'
    )
  ).toBeNull()
})

it('allows ARM continuation only on the same host, path, and API version', () => {
  const link = validateArmNextLink(
    `https://management.azure.com${expectedPath}?api-version=${apiVersion}&$skiptoken=opaque`,
    expectedPath,
    apiVersion
  )

  expect(link.hostname).toBe('management.azure.com')
  expect(link.pathname).toBe(expectedPath)
  expect(link.searchParams.get('$skiptoken')).toBe('opaque')
})

it.each([
  `https://attacker.example${expectedPath}?api-version=${apiVersion}&$skiptoken=opaque`,
  `https://management.azure.com.evil.example${expectedPath}?api-version=${apiVersion}`,
  `http://management.azure.com${expectedPath}?api-version=${apiVersion}`,
  `https://user@management.azure.com${expectedPath}?api-version=${apiVersion}`,
  `https://management.azure.com/subscriptions/other/providers/Microsoft.CognitiveServices/accounts?api-version=${apiVersion}`,
  `https://management.azure.com${expectedPath}?api-version=2020-01-01`
])('rejects an unsafe ARM continuation link: %s', (link) => {
  expect(() => validateArmNextLink(link, expectedPath, apiVersion)).toThrow(
    new FoundryDiscoveryError('response')
  )
})

it.each(['subscription', 'tenant'] as const)(
  'uses only the selected %s identity for the ARM token',
  async (kind) => {
    let args: string[] = []
    await getFoundryArmToken(
      { kind, subscriptionId: 'subscription', tenantId: 'tenant', userFingerprint: 'profile' },
      new AbortController().signal,
      async (received) => {
        args = received
        return JSON.stringify({
          accessToken: 'fixture',
          expires_on: 4102444800
        })
      }
    )
    expect(args).toContain(kind === 'subscription' ? '--subscription' : '--tenant')
    expect(args).not.toContain(kind === 'subscription' ? '--tenant' : '--subscription')
    expect(args).toContain('https://management.azure.com/.default')
  }
)
