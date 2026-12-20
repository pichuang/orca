import type { FoundryDeploymentDiscoveryApi } from './foundry-deployment-discovery'

export const FOUNDRY_TOKEN_SCOPES = [
  'https://cognitiveservices.azure.com/.default',
  'https://ai.azure.com/.default'
] as const

export type FoundryTokenScope = (typeof FOUNDRY_TOKEN_SCOPES)[number]

export const FOUNDRY_WIRES = [
  'openai-responses',
  'openai-chat-completions',
  'anthropic-messages'
] as const
export type FoundryWire = (typeof FOUNDRY_WIRES)[number]
export const DEFAULT_FOUNDRY_WIRE: FoundryWire = 'openai-responses'
export const FOUNDRY_PROVIDER = 'orca-foundry'

export type FoundryIdentitySelection =
  | { kind: 'default' }
  | { kind: 'subscription'; reference: string }
  | { kind: 'tenant'; reference: string }

export type FoundryIdentityChoice = {
  reference: string
  label: string
  tenantNumber?: number
}

export type FoundryIdentityOptions = {
  subscriptions: FoundryIdentityChoice[]
  tenants: FoundryIdentityChoice[]
}

export type FoundryAuth =
  | { kind: 'api-key' }
  | { kind: 'entra'; scope: FoundryTokenScope; identity?: FoundryIdentitySelection }

export type FoundryConnection = {
  id: string
  endpoint: string
  deployment: string
  wire: FoundryWire
  auth: FoundryAuth
}

export type FoundryState = { revision: string | null; connection: FoundryConnection | null }
export type FoundryDraft = Omit<FoundryConnection, 'id' | 'auth' | 'wire'> & {
  wire?: FoundryWire
  revision: string | null
  auth: { kind: 'api-key'; apiKey: string } | Extract<FoundryAuth, { kind: 'entra' }>
}
export type FoundryFailure =
  | 'invalid'
  | 'endpoint'
  | 'deployment'
  | 'key'
  | 'removed'
  | 'server'
  | 'interrupted'
  | 'storage'
  | 'conflict'
  | 'unauthorized'
  | 'entra-cli'
  | 'entra-login'
  | 'entra-tenant'
  | 'entra-identity'
  | 'entra-token'
  | 'entra-scope'
  | 'entra-unauthorized'
  | 'entra-role'
  | 'entra-forbidden'
  | 'local-auth-disabled'
  | 'network-acl'
  | 'forbidden'
  | 'missing'
  | 'throttled'
  | 'dns'
  | 'tls'
  | 'timeout'
  | 'cancelled'
  | 'network'
  | 'bad-request'
  | 'chat-tools-reasoning'
  | 'content-filter'
  | 'context-length'
  | 'incomplete'
  | 'response'

export type FoundryDiagnosticStage =
  | 'configuration'
  | 'authentication'
  | 'network'
  | 'inference'
  | 'response'
export type FoundryDiagnostic = {
  stage: FoundryDiagnosticStage
  failure: FoundryFailure
  httpStatus?: number
  retryAfterSeconds?: number
  correlationId?: string
}

export type FoundryResult =
  | { state: FoundryState }
  | { error: FoundryFailure; diagnostic?: FoundryDiagnostic }
export type FoundryIdentityOptionsResult =
  | { identities: FoundryIdentityOptions }
  | { error: FoundryFailure }
export type FoundryApi = {
  list(): Promise<FoundryResult>
  listIdentities(refresh?: boolean): Promise<FoundryIdentityOptionsResult>
  save(input: FoundryDraft): Promise<FoundryResult>
  remove(revision: string): Promise<FoundryResult>
  check(input: FoundryDraft, id: string): Promise<FoundryResult>
  test(input: FoundryDraft, id: string): Promise<FoundryResult>
  cancel(id: string): Promise<void>
  discovery?: FoundryDeploymentDiscoveryApi
}
