import { z } from 'zod'
import type {
  FoundryFailure,
  FoundryWire
} from '../../../shared/model-providers/foundry-connection'
import {
  classifyFoundryResponse,
  parseFoundryRetryAfter,
  readFoundryCorrelationId
} from '../../../shared/model-providers/foundry-diagnostics'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { mainSessionFetch } from '../../network/main-session-fetch'
import type { FoundryStore, FoundryTarget } from './connection-store'
import { FoundryError } from './foundry-error'

type FoundryProbeStore = Pick<FoundryStore, 'prepareTest' | 'list'>

const upstreamError = lazyZodSchema(() =>
  z.object({
    error: z
      .object({
        code: z.string().optional(),
        type: z.string().optional(),
        message: z.string().optional()
      })
      .optional()
  })
)

async function readJson(body: ReadableStream<Uint8Array>): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > 65536) {
      throw new FoundryError('response')
    }
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

async function classifyResponse(response: Response, auth: 'api-key' | 'entra') {
  let value: unknown
  if (response.body) {
    value = await readJson(response.body).catch(() => undefined)
  }
  const parsed = upstreamError.safeParse(value)
  return classifyFoundryResponse(response.status, parsed.success ? parsed.data : value, auth)
}

export function classifyFailure(error: unknown, signal: AbortSignal): FoundryFailure {
  if (signal.aborted) {
    return signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'
  }
  if (error instanceof FoundryError) {
    return error.code
  }
  const cause = error instanceof Error ? error.cause : undefined
  const code =
    cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : ''
  const message = error instanceof Error ? error.message : ''
  if (message.includes('ERR_NAME_NOT_RESOLVED')) {
    return 'dns'
  }
  if (/ERR_(?:CERT|SSL|TLS)_/.test(message)) {
    return 'tls'
  }
  if (message.includes('TIMED_OUT')) {
    return 'timeout'
  }
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) {
    return 'dns'
  }
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) {
    return 'tls'
  }
  if (code.includes('TIMEOUT')) {
    return 'timeout'
  }
  return 'network'
}

export async function requestFoundry(
  target: FoundryTarget,
  payload: Record<string, unknown>,
  signal: AbortSignal
) {
  const auth = await target.authorize(signal)
  signal.throwIfAborted()
  const anthropic = target.wire === 'anthropic-messages'
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (anthropic) {
    headers['anthropic-version'] = '2023-06-01'
  }
  if (auth.kind === 'entra') {
    headers.authorization = `Bearer ${auth.token}`
  } else {
    headers[anthropic ? 'x-api-key' : 'api-key'] = auth.key
  }
  let response: Response
  try {
    response = await mainSessionFetch(`${target.endpoint}${paths[target.wire]}`, {
      method: 'POST',
      redirect: 'manual',
      signal,
      headers,
      body: JSON.stringify({
        ...payload,
        model: target.deployment,
        ...(anthropic ? {} : { store: false })
      })
    })
  } catch (error) {
    throw new FoundryError(classifyFailure(error, signal), undefined, undefined, 'network')
  }
  if (!response.ok || !response.body) {
    const { status } = response
    const retryAfterSeconds =
      status === 429 ? parseFoundryRetryAfter(response.headers.get('retry-after')) : undefined
    const correlationId = readFoundryCorrelationId(response.headers)
    const reason = await classifyResponse(response, auth.kind)
    if (reason === 'entra-unauthorized' && auth.kind === 'entra') {
      auth.onUnauthorized?.()
    }
    signal.throwIfAborted()
    throw new FoundryError(
      reason,
      status >= 100 && status <= 599 ? status : undefined,
      retryAfterSeconds,
      'response',
      correlationId
    )
  }
  return response.body
}

const paths: Record<FoundryWire, string> = {
  'openai-responses': '/openai/v1/responses',
  'openai-chat-completions': '/openai/v1/chat/completions',
  'anthropic-messages': '/anthropic/v1/messages'
}

const probeMessages = [{ role: 'user', content: 'Reply OK' }]
const probes = {
  'openai-responses': {
    request: { input: 'Reply OK', max_output_tokens: 32, stream: false },
    response: lazyZodSchema(() => z.object({ status: z.enum(['completed', 'incomplete']) }))
  },
  'openai-chat-completions': {
    request: { messages: probeMessages, max_completion_tokens: 32, stream: false },
    response: lazyZodSchema(() =>
      z.object({
        choices: z.array(z.object({ finish_reason: z.enum(['stop', 'length']) })).min(1)
      })
    )
  },
  'anthropic-messages': {
    request: { messages: probeMessages, max_tokens: 32, stream: false },
    response: lazyZodSchema(() =>
      z.object({
        type: z.literal('message'),
        stop_reason: z.enum(['end_turn', 'max_tokens', 'stop_sequence'])
      })
    )
  }
}

export async function checkDeploymentConfiguration(
  store: FoundryProbeStore,
  input: unknown,
  signal: AbortSignal
) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)])
  const draft = await store.prepareTest(input, timeout)
  await draft.target.authorize(timeout)
  const state = await store.list()
  timeout.throwIfAborted()
  if (state.revision !== draft.revision) {
    throw new FoundryError('conflict')
  }
  return state
}

export async function testDeployment(
  store: FoundryProbeStore,
  input: unknown,
  signal: AbortSignal
) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)])
  const draft = await store.prepareTest(input, timeout)
  try {
    const probe = probes[draft.target.wire]
    const body = await requestFoundry(draft.target, probe.request, timeout)
    const result = await readJson(body)
    const parsed = probe.response.safeParse(result)
    if (!parsed.success) {
      throw new FoundryError('response')
    }
    if (
      ('status' in parsed.data && parsed.data.status === 'incomplete') ||
      ('choices' in parsed.data &&
        parsed.data.choices.some((choice) => choice.finish_reason === 'length')) ||
      ('stop_reason' in parsed.data && parsed.data.stop_reason === 'max_tokens')
    ) {
      throw new FoundryError('incomplete')
    }
    const state = await store.list()
    timeout.throwIfAborted()
    if (state.revision !== draft.revision) {
      throw new FoundryError('conflict')
    }
    return state
  } catch (error) {
    if (error instanceof FoundryError) {
      throw error
    }
    throw new FoundryError(
      error instanceof SyntaxError ? 'response' : classifyFailure(error, timeout),
      undefined,
      undefined,
      error instanceof SyntaxError ? 'response' : 'network'
    )
  }
}
