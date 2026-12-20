import { z } from 'zod'
import type {
  FoundryFailure,
  FoundryWire
} from '../../../shared/model-providers/foundry-connection'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { mainSessionFetch } from '../../network/main-session-fetch'
import type { FoundryStore, FoundryTarget } from './connection-store'
import { FoundryError } from './foundry-error'

const statuses: Record<number, FoundryFailure> = {
  404: 'missing',
  429: 'throttled'
}

const upstreamError = lazyZodSchema(() =>
  z.object({
    error: z.object({
      code: z.string().optional(),
      type: z.string().optional(),
      message: z.string().optional()
    })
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

async function classifyResponse(response: Response, entra: boolean): Promise<FoundryFailure> {
  const { status, body } = response
  if ((status === 400 || status === 403 || (status === 401 && entra)) && body) {
    // Use allowlisted error signals only, never the upstream text as display copy.
    const parsed = upstreamError.safeParse(await readJson(body).catch(() => undefined))
    const code = parsed.data?.error.code?.toLowerCase()
    const message = parsed.data?.error.message ?? ''
    if (status === 400) {
      if (code === 'context_length_exceeded') {
        return 'context-length'
      }
      if (
        parsed.data?.error.type === 'invalid_request_error' &&
        /^prompt is too long\b/i.test(message)
      ) {
        return 'context-length'
      }
      if (code === 'content_filter' || code === 'responsibleaipolicyviolation') {
        return 'content-filter'
      }
      return 'bad-request'
    }
    if (status === 401 && code === 'permissiondenied') {
      return 'entra-role'
    }
    if (
      code === 'publicnetworkaccessdisabled' ||
      code === 'ipforbidden' ||
      code === 'forbiddenbyfirewall' ||
      /public (?:network )?access is disabled|virtual network\/firewall rules|denied by (?:the )?network access control/i.test(
        message
      )
    ) {
      return 'network-acl'
    }
  } else {
    await body?.cancel()
  }
  switch (status) {
    case 400:
      return 'bad-request'
    case 401:
      return entra ? 'entra-unauthorized' : 'unauthorized'
    case 403:
      return entra ? 'entra-role' : 'forbidden'
    default:
      return statuses[status] ?? (status >= 500 ? 'server' : 'response')
  }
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
  const response = await mainSessionFetch(`${target.endpoint}${paths[target.wire]}`, {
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
  if (!response.ok || !response.body) {
    const { status } = response
    const retryAfter = status === 429 ? response.headers.get('retry-after') : null
    const reason = await classifyResponse(response, auth.kind === 'entra')
    if (reason === 'entra-unauthorized' && auth.kind === 'entra') {
      auth.onUnauthorized?.()
    }
    signal.throwIfAborted()
    throw new FoundryError(
      reason,
      status >= 400 && status <= 599 ? status : undefined,
      retryAfter && /^\d{1,6}$/.test(retryAfter) ? retryAfter : undefined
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

export async function testDeployment(store: FoundryStore, input: unknown, signal: AbortSignal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)])
  const draft = await store.prepareTest(input)
  try {
    const probe = probes[draft.target.wire]
    const body = await requestFoundry(draft.target, probe.request, timeout)
    const result = await readJson(body)
    if (!probe.response.safeParse(result).success) {
      throw new FoundryError('response')
    }
    const state = await store.list()
    timeout.throwIfAborted()
    if (state.revision !== draft.revision) {
      throw new FoundryError('conflict')
    }
    return state
  } catch (error) {
    throw new FoundryError(
      error instanceof SyntaxError ? 'response' : classifyFailure(error, timeout)
    )
  }
}
