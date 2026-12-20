import { expect, it } from 'vitest'
import { FOUNDRY_PROVIDER_SOURCE } from './foundry-provider-source'

it('uses only Pi 1.10.0-compatible root and compat imports', async () => {
  expect(FOUNDRY_PROVIDER_SOURCE).toContain("import('@earendil-works/pi-ai')")
  expect(FOUNDRY_PROVIDER_SOURCE).toContain("import('@earendil-works/pi-ai/compat')")
  expect(FOUNDRY_PROVIDER_SOURCE).not.toContain('/api/openai-responses')
  expect(FOUNDRY_PROVIDER_SOURCE).not.toContain('/api/openai-completions')
  expect(FOUNDRY_PROVIDER_SOURCE).not.toContain('/api/anthropic-messages')
  expect(FOUNDRY_PROVIDER_SOURCE).toContain('Microsoft Foundry could not load')
})
