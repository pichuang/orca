import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { issueFoundryRequest } from './request-bridge'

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
      resolve: async () => ({
        id,
        authorize: async () =>
          kind === 'api-key'
            ? { headers: { 'api-key': apiKey } }
            : { headers: { authorization: `Bearer ${apiKey}` } },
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
        fetch(`http://127.0.0.1:${a.port}/responses`, {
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
