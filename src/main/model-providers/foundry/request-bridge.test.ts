import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { issueFoundryRequest } from './request-bridge'
import type { FoundryTarget } from './connection-store'
import { requestFoundry } from './openai-v1'

it.each(['api-key', 'entra'])(
  'binds a single Responses stream to its own ticket and substitutes host %s credentials',
  async (kind) => {
    const id = randomUUID()
    const apiKey = randomUUID()
    const requests: unknown[] = []
    await using upstream = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) {
        body += chunk
      }
      requests.push([req.url, req.headers['api-key'], req.headers.authorization, JSON.parse(body)])
      res.write('data: first\n\n')
      res.end('data: second\n\n')
    })
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const address = upstream.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing test server')
    }
    const store = {
      resolve: async (): Promise<FoundryTarget> => ({
        authorize: async () =>
          kind === 'api-key' ? { kind: 'api-key', key: apiKey } : { kind: 'entra', token: apiKey },
        wire: 'openai-responses',
        deployment: 'demo',
        endpoint: `http://127.0.0.1:${address.port}`
      })
    }
    const first = new AbortController()
    const second = new AbortController()
    try {
      const a = JSON.parse(await issueFoundryRequest(store, id, first.signal))
      const b = JSON.parse(await issueFoundryRequest(store, id, second.signal))
      const send = (token: string) =>
        fetch(`http://127.0.0.1:${a.port}/inference`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'api-key': 'wrong' },
          body: JSON.stringify({
            model: id,
            input: [],
            stream: true,
            store: true,
            reasoning: { effort: 'medium' },
            include: ['reasoning.encrypted_content'],
            tool_choice: 'auto',
            prompt_cache_key: 'demo',
            url: 'https://ignored.invalid'
          })
        })
      expect((await send(b.token)).status).toBe(403)
      second.abort()
      const response = await send(a.token)
      expect(await response.text()).toBe('data: first\n\ndata: second\n\n')
      expect(JSON.stringify([...response.headers])).not.toContain(apiKey)
      await expect(send(a.token)).rejects.toThrow()
      expect(requests).toEqual([
        [
          '/openai/v1/responses',
          kind === 'api-key' ? apiKey : undefined,
          kind === 'entra' ? `Bearer ${apiKey}` : undefined,
          {
            model: 'demo',
            input: [],
            stream: true,
            store: false,
            reasoning: { effort: 'medium' },
            include: ['reasoning.encrypted_content'],
            tool_choice: 'auto',
            prompt_cache_key: 'demo'
          }
        ]
      ])
    } finally {
      first.abort()
      second.abort()
    }
  }
)

it('never changes the Chat Completions wire or invalidates a valid token on 401 PermissionDenied', async () => {
  const requests: string[] = []
  let invalidations = 0
  const failures = ['PermissionDenied', 'InvalidToken']
  await using upstream = createServer((req, res) => {
    requests.push(req.url ?? '')
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { code: failures.shift(), message: 'private diagnostic' } }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const address = upstream.address()
  if (!address || typeof address === 'string') {
    throw new Error('Missing test server')
  }
  const target: FoundryTarget = {
    wire: 'openai-chat-completions',
    deployment: 'demo',
    endpoint: `http://127.0.0.1:${address.port}`,
    authorize: async () => ({
      kind: 'entra',
      token: 'fixture',
      onUnauthorized: () => {
        invalidations++
      }
    })
  }
  const send = () => requestFoundry(target, {}, new AbortController().signal)
  await expect(send()).rejects.toMatchObject({ code: 'entra-role', status: 401 })
  expect(invalidations).toBe(0)
  await expect(send()).rejects.toMatchObject({ code: 'entra-unauthorized', status: 401 })
  expect(invalidations).toBe(1)
  expect(requests).toEqual(['/openai/v1/chat/completions', '/openai/v1/chat/completions'])
})

it('keeps bounded HTTP diagnostics and never returns the upstream error body', async () => {
  await using upstream = createServer((_req, res) => {
    res.writeHead(429, {
      'content-type': 'application/json',
      'retry-after': '60',
      'x-ms-request-id': '6b3f4f3e-80db-4da5-8e06-d13c6a9c5df1'
    })
    res.end(JSON.stringify({ error: { code: 'RateLimited', message: 'private upstream detail' } }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const address = upstream.address()
  if (!address || typeof address === 'string') {
    throw new Error('Missing test server')
  }
  const target: FoundryTarget = {
    wire: 'openai-responses',
    deployment: 'demo',
    endpoint: `http://127.0.0.1:${address.port}`,
    authorize: async () => ({ kind: 'api-key', key: 'unused' })
  }
  let error: unknown
  try {
    await requestFoundry(target, {}, new AbortController().signal)
  } catch (caught) {
    error = caught
  }

  expect(error).toMatchObject({
    code: 'throttled',
    status: 429,
    retryAfterSeconds: 60,
    stage: 'response',
    correlationId: '6b3f4f3e-80db-4da5-8e06-d13c6a9c5df1'
  })
  expect(error).toBeInstanceOf(Error)
  if (!(error instanceof Error)) {
    throw new Error('Expected a sanitized Foundry error')
  }
  expect(error.message).toBe('throttled')
})
