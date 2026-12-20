import { expect, it } from 'vitest'
import { validateArmNextLink } from './foundry-arm-rest'
import { FoundryDiscoveryError } from './foundry-discovery-error'

const expectedPath = '/subscriptions/subscription-id/providers/Microsoft.CognitiveServices/accounts'
const apiVersion = '2025-06-01'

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
