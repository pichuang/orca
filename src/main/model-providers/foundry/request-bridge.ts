import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { type FoundryStore, FoundryError } from './connection-store'
import { classifyFailure, requestResponses } from './openai-v1'

const payload = lazyZodSchema(() =>
  z.object({
    model: z.uuid(),
    stream: z.literal(true),
    input: z.array(z.unknown()),
    instructions: z.string().optional(),
    tools: z.array(z.looseObject({ type: z.literal('function') })).optional(),
    max_output_tokens: z.number().int().positive().max(8192).optional(),
    parallel_tool_calls: z.boolean().optional()
  })
)

async function parseRequest(req: IncomingMessage, id: string) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16 * 1024 * 1024) {
      throw new FoundryError('invalid')
    }
    chunks.push(chunk)
  }
  const value = payload.safeParse(JSON.parse(Buffer.concat(chunks).toString()))
  if (!value.success || value.data.model !== id) {
    throw new FoundryError('invalid')
  }
  return value.data
}

// One Pi fetch gets one POST. Only the live child's RPC reply carries the capability.
export async function issueFoundryRequest(
  store: Pick<FoundryStore, 'resolve'>,
  id: string,
  lifetime: AbortSignal
) {
  lifetime.throwIfAborted()
  const token = randomBytes(32).toString('hex')
  const stop = new AbortController()
  const signal = AbortSignal.any([lifetime, stop.signal, AbortSignal.timeout(300000)])
  let claimed = false
  const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
    if (
      claimed ||
      req.method !== 'POST' ||
      req.url !== '/responses' ||
      req.headers.origin ||
      req.headers.authorization !== `Bearer ${token}`
    ) {
      res.writeHead(403, { connection: 'close' }).end()
      return
    }
    claimed = true
    clearTimeout(expiry)
    server.close()
    res.once('close', () => stop.abort())
    async function forward() {
      const params = await parseRequest(req, id)
      const target = await store.resolve(id)
      const body = await requestResponses(target, params, signal)
      res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
      for await (const bytes of body) {
        if (!res.write(bytes)) {
          await once(res, 'drain', { signal })
        }
      }
      res.end()
    }
    void forward().catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      res.writeHead(400, { 'content-type': 'application/json', connection: 'close' }).end(
        JSON.stringify({
          error: { message: `Microsoft Foundry — ${classifyFailure(error, signal)}` }
        })
      )
    })
  })
  const expiry = setTimeout(() => stop.abort(), 10000)
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(expiry)
      server.close()
      server.closeAllConnections()
    },
    { once: true }
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening', { signal })
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new FoundryError('network')
  }
  return JSON.stringify({ port: address.port, token })
}
