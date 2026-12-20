import type { FoundryFailure } from './foundry-connection'

type AuthKind = 'api-key' | 'entra'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function errorFields(body: unknown) {
  if (!isRecord(body)) {
    return { code: '', type: '', message: '' }
  }
  const error = isRecord(body.error) ? body.error : body
  const code =
    typeof error.code === 'string' ? error.code : typeof error.type === 'string' ? error.type : ''
  return {
    code: code.toLowerCase().replace(/[_-]/g, ''),
    type: typeof error.type === 'string' ? error.type.toLowerCase().replace(/[_-]/g, '') : '',
    message: typeof error.message === 'string' ? error.message : ''
  }
}

const localAuthDisabledCodes = new Set([
  'localauthdisabled',
  'localauthenticationdisabled',
  'apikeyauthenticationdisabled',
  'keybasedauthenticationdisabled'
])

export function classifyFoundryResponse(
  status: number,
  body: unknown,
  auth: AuthKind
): FoundryFailure {
  const { code, type, message } = errorFields(body)
  const disabledLocalAuth =
    localAuthDisabledCodes.has(code) ||
    /\blocal authentication is disabled\b|\bapi[- ]key authentication is disabled\b/i.test(message)

  if (auth === 'api-key' && (status === 401 || status === 403) && disabledLocalAuth) {
    return 'local-auth-disabled'
  }
  if (
    (status === 401 || status === 403) &&
    auth === 'entra' &&
    (code === 'permissiondenied' ||
      /principal does not have access to (?:the )?api\/operation/i.test(message))
  ) {
    return 'entra-role'
  }
  if (status === 401 || status === 403) {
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
  }

  if (status === 400) {
    if (
      /^function tools with reasoning_effort are not supported for .+ in \/v1\/chat\/completions\b/i.test(
        message
      )
    ) {
      return 'chat-tools-reasoning'
    }
    if (
      code === 'contextlengthexceeded' ||
      (type === 'invalidrequesterror' && /^prompt is too long\b/i.test(message))
    ) {
      return 'context-length'
    }
    if (code === 'contentfilter' || code === 'responsibleaipolicyviolation') {
      return 'content-filter'
    }
    return 'bad-request'
  }
  if (status === 401) {
    return auth === 'entra' ? 'entra-unauthorized' : 'unauthorized'
  }
  if (status === 403) {
    return auth === 'entra' ? 'entra-forbidden' : 'forbidden'
  }
  if (status === 404) {
    return 'missing'
  }
  if (status === 429) {
    return 'throttled'
  }
  if (status >= 500) {
    return 'server'
  }
  return 'response'
}

export function parseFoundryRetryAfter(value: string | null): number | undefined {
  if (!value || !/^\d{1,6}$/.test(value)) {
    return undefined
  }
  const seconds = Number(value)
  return Number.isSafeInteger(seconds) && seconds <= 86400 ? seconds : undefined
}

const correlationHeaders = [
  'apim-request-id',
  'x-ms-request-id',
  'x-ms-correlation-request-id',
  'x-request-id'
] as const

export function readFoundryCorrelationId(headers: Headers): string | undefined {
  for (const header of correlationHeaders) {
    const value = headers.get(header)
    if (value && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
      return value
    }
  }
  return undefined
}
