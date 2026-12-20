import type { FoundryFailure } from '../../../shared/model-providers/foundry-connection'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { FoundryError, type FoundryStore } from './connection-store'

const statuses: Record<number, FoundryFailure> = {
  401: 'unauthorized',
  403: 'forbidden',
  404: 'missing',
  429: 'throttled'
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

export async function requestResponses(
  target: { endpoint: string; deployment: string; apiKey: string },
  payload: Record<string, unknown>,
  signal: AbortSignal
) {
  const response = await mainSessionFetch(`${target.endpoint}/openai/v1/responses`, {
    method: 'POST',
    redirect: 'manual',
    signal,
    headers: { 'content-type': 'application/json', 'api-key': target.apiKey },
    body: JSON.stringify({ ...payload, model: target.deployment, store: false })
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    const { status } = response
    const retryAfter = status === 429 ? response.headers.get('retry-after') : null
    throw new FoundryError(
      statuses[status] ?? (status >= 500 ? 'server' : 'response'),
      status >= 400 && status <= 599 ? status : undefined,
      retryAfter && /^\d{1,6}$/.test(retryAfter) ? retryAfter : undefined
    )
  }
  return response.body
}

export async function testDeployment(store: FoundryStore, input: unknown, signal: AbortSignal) {
  const draft = await store.prepare(input)
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)])
  try {
    const body = await requestResponses(
      { ...draft.connection, apiKey: draft.apiKey },
      { input: 'Reply OK', max_output_tokens: 32, stream: false },
      timeout
    )
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of body) {
      size += chunk.byteLength
      if (size > 65536) {
        throw new FoundryError('response')
      }
      chunks.push(Buffer.from(chunk))
    }
    const result: unknown = JSON.parse(Buffer.concat(chunks).toString())
    if (
      !result ||
      typeof result !== 'object' ||
      !('status' in result) ||
      (result.status !== 'completed' && result.status !== 'incomplete')
    ) {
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
