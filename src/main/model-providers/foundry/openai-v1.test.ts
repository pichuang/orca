import { beforeEach, expect, it, vi } from 'vitest'
import type { FoundryState } from '../../../shared/model-providers/foundry-connection'
import type { FoundryTarget } from './connection-store'

const { fetch } = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../../network/main-session-fetch', () => ({ mainSessionFetch: fetch }))

import { requestFoundry, testDeployment } from './inference'

const state: FoundryState = { revision: 'revision', connection: null }

beforeEach(() => {
  fetch.mockReset()
})

it.each([
  ['openai-responses', { status: 'incomplete' }],
  ['openai-chat-completions', { choices: [{ finish_reason: 'length' }] }],
  ['anthropic-messages', { type: 'message', stop_reason: 'max_tokens' }]
] as const)('reports an incomplete %s probe as a failure', async (wire, response) => {
  fetch.mockResolvedValue(new Response(JSON.stringify(response)))
  const target: FoundryTarget = {
    wire,
    endpoint: 'https://resource.services.ai.azure.com',
    deployment: 'probe',
    authorize: async () => ({ kind: 'api-key', key: 'unused' })
  }
  const store = {
    list: async () => state,
    prepareTest: async () => ({ target, revision: state.revision })
  }

  await expect(testDeployment(store, {}, new AbortController().signal)).rejects.toMatchObject({
    code: 'incomplete',
    stage: 'response'
  })
})

it.each(['openai-responses', 'openai-chat-completions', 'anthropic-messages'] as const)(
  'classifies sanitized service errors consistently for %s',
  async (wire) => {
    fetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { type: 'invalid_request_error', message: 'prompt is too long' }
        }),
        { status: 400 }
      )
    )
    const target: FoundryTarget = {
      wire,
      endpoint: 'https://resource.services.ai.azure.com',
      deployment: 'probe',
      authorize: async () => ({ kind: 'entra', token: 'fixture' })
    }
    await expect(requestFoundry(target, {}, new AbortController().signal)).rejects.toMatchObject({
      code: 'context-length',
      stage: 'response'
    })
  }
)
