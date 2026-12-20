import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { FoundryWire } from '../../../shared/model-providers/foundry-connection'
import type { FoundryStore } from './connection-store'
import { FoundryError } from './foundry-error'
import { classifyFailure, requestFoundry } from './inference'
import { anthropicPayload } from './anthropic-messages'

const payload = lazyZodSchema(() =>
  z.object({
    model: z.uuid(),
    stream: z.literal(true),
    input: z.array(z.unknown()),
    instructions: z.string().optional(),
    tools: z.array(z.looseObject({ type: z.literal('function') })).optional(),
    max_output_tokens: z.number().int().positive().max(8192).optional(),
    parallel_tool_calls: z.boolean().optional(),
    tool_choice: z
      .union([
        z.enum(['auto', 'none', 'required']),
        z.strictObject({ type: z.literal('function'), name: z.string() })
      ])
      .optional(),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    prompt_cache_key: z.string().max(64).optional(),
    reasoning: z
      .strictObject({ effort: z.string().optional(), summary: z.string().optional() })
      .optional(),
    include: z.array(z.literal('reasoning.encrypted_content')).optional()
  })
)

const chatPayload = lazyZodSchema(() =>
  z.object({
    model: z.uuid(),
    stream: z.literal(true),
    messages: z.array(
      z.looseObject({ role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']) })
    ),
    tools: z.array(z.looseObject({ type: z.literal('function') })).optional(),
    tool_choice: z
      .union([
        z.enum(['auto', 'none', 'required']),
        z.strictObject({
          type: z.literal('function'),
          function: z.strictObject({ name: z.string() })
        })
      ])
      .optional(),
    stream_options: z.strictObject({ include_usage: z.literal(true) }).optional(),
    max_completion_tokens: z.number().int().positive().max(8192).optional(),
    temperature: z.number().min(0).max(2).optional()
  })
)

const schemas = {
  'openai-responses': payload,
  'openai-chat-completions': chatPayload,
  'anthropic-messages': anthropicPayload
}

async function parseRequest(req: IncomingMessage, id: string, wire: FoundryWire) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16 * 1024 * 1024) {
      throw new FoundryError('invalid')
    }
    chunks.push(chunk)
  }
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new FoundryError('invalid')
  }
  const value = schemas[wire].safeParse(body)
  if (!value.success || value.data.model !== id) {
    throw new FoundryError('invalid')
  }

  return value.data
}

// One Pi fetch gets one POST. Only the live child's RPC reply carries the capability.
export async function issueFoundryRequest(
  store: Pick<FoundryStore, 'resolve'>,
  id: string,
  lifetime: AbortSignal,
  release?: () => void
) {
  lifetime.throwIfAborted()
  const token = randomBytes(32).toString('hex')
  const stop = new AbortController()
  const signal = AbortSignal.any([lifetime, stop.signal, AbortSignal.timeout(300000)])
  let claimed = false
  const expected = Buffer.from(`Bearer ${token}`)
  const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
    const presented = Buffer.from(req.headers.authorization ?? '')
    if (
      claimed ||
      req.method !== 'POST' ||
      req.url !== '/inference' ||
      req.headers.origin ||
      presented.length !== expected.length ||
      !timingSafeEqual(presented, expected)
    ) {
      res.writeHead(403, { connection: 'close' }).end()
      return
    }
    claimed = true
    clearTimeout(expiry)
    server.close()
    res.once('close', () => stop.abort())
    async function forward() {
      const target = await store.resolve(id)
      const params = await parseRequest(req, id, target.wire)
      const body = await requestFoundry(target, params, signal)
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
      const status = error instanceof FoundryError ? error.status : undefined
      const retryAfterSeconds = error instanceof FoundryError ? error.retryAfterSeconds : undefined
      const reason = classifyFailure(error, signal)
      const diagnostic =
        error instanceof FoundryError
          ? error.diagnostic()
          : { stage: 'network' as const, failure: reason }
      res
        .writeHead(status ?? 400, {
          'content-type': 'application/json',
          connection: 'close',
          'x-orca-foundry-error': reason,
          ...(status ? { 'x-orca-foundry-status': String(status) } : {}),
          'x-orca-foundry-stage': diagnostic.stage,
          ...(diagnostic.correlationId
            ? { 'x-orca-foundry-correlation-id': diagnostic.correlationId }
            : {}),
          ...(retryAfterSeconds !== undefined ? { 'retry-after': String(retryAfterSeconds) } : {})
        })
        .end(JSON.stringify({ error: { message: reason } }))
    })
  })
  const expiry = setTimeout(() => stop.abort(), 10000)
  signal.addEventListener(
    'abort',
    () => {
      release?.()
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
