import { describe, expect, it } from 'vitest'
import {
  classifyFoundryResponse,
  parseFoundryRetryAfter,
  readFoundryCorrelationId
} from './foundry-diagnostics'

describe('classifyFoundryResponse', () => {
  it('only labels disabled local auth and denied Entra roles from explicit service codes', () => {
    expect(classifyFoundryResponse(401, { error: { code: 'LocalAuthDisabled' } }, 'api-key')).toBe(
      'local-auth-disabled'
    )
    expect(classifyFoundryResponse(401, { error: { code: 'PermissionDenied' } }, 'entra')).toBe(
      'entra-role'
    )
    expect(classifyFoundryResponse(403, { error: { code: 'LocalAuthDisabled' } }, 'entra')).toBe(
      'entra-forbidden'
    )
    expect(classifyFoundryResponse(403, { error: { code: 'Forbidden' } }, 'entra')).toBe(
      'entra-forbidden'
    )
  })

  it('recognizes Anthropic error envelopes and only explicit network ACL signals', () => {
    expect(
      classifyFoundryResponse(
        403,
        { type: 'error', error: { type: 'permission_denied', message: 'denied' } },
        'entra'
      )
    ).toBe('entra-role')
    expect(classifyFoundryResponse(403, { error: { code: 'IpForbidden' } }, 'api-key')).toBe(
      'network-acl'
    )
    expect(classifyFoundryResponse(403, { error: { message: 'Forbidden' } }, 'api-key')).toBe(
      'forbidden'
    )
  })

  it('only identifies Chat Completions tool restrictions from the explicit service error', () => {
    const message =
      "Function tools with reasoning_effort are not supported for example in /v1/chat/completions. Use /v1/responses or set reasoning_effort to 'none'."
    expect(classifyFoundryResponse(400, { error: { message } }, 'entra')).toBe(
      'chat-tools-reasoning'
    )
    expect(
      classifyFoundryResponse(400, { error: { message: 'Tools are not supported' } }, 'entra')
    ).toBe('bad-request')
    expect(classifyFoundryResponse(403, { error: { message } }, 'entra')).toBe('entra-forbidden')
  })
})

describe('Foundry response metadata validation', () => {
  it('accepts only bounded Retry-After seconds and safe correlation identifiers', () => {
    expect(parseFoundryRetryAfter('60')).toBe(60)
    expect(parseFoundryRetryAfter('86401')).toBeUndefined()
    expect(parseFoundryRetryAfter('Wed, 21 Oct 2030 07:28:00 GMT')).toBeUndefined()
    expect(
      readFoundryCorrelationId(
        new Headers({ 'x-ms-request-id': 'c5b105c2-aed7-44b7-991d-1cd6f56c4b5c' })
      )
    ).toBe('c5b105c2-aed7-44b7-991d-1cd6f56c4b5c')
    expect(
      readFoundryCorrelationId(new Headers({ 'x-ms-request-id': 'secret id' }))
    ).toBeUndefined()
  })
})
