import type { FoundryDeploymentDiscoveryApi } from './foundry-deployment-discovery'

export const FOUNDRY_TOKEN_SCOPES = [
  'https://cognitiveservices.azure.com/.default',
  'https://ai.azure.com/.default'
] as const

export type FoundryTokenScope = (typeof FOUNDRY_TOKEN_SCOPES)[number]

export const FOUNDRY_WIRES = ['openai-responses', 'openai-chat-completions'] as const
export type FoundryWire = (typeof FOUNDRY_WIRES)[number]
export const DEFAULT_FOUNDRY_WIRE: FoundryWire = 'openai-responses'
export const FOUNDRY_PROVIDER = 'orca-foundry'

export type FoundryAuth = { kind: 'api-key' } | { kind: 'entra'; scope: FoundryTokenScope }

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
  | 'entra-token'
  | 'entra-scope'
  | 'entra-unauthorized'
  | 'entra-role'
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
  | 'content-filter'
  | 'context-length'
  | 'response'

export type FoundryResult = { state: FoundryState } | { error: FoundryFailure }
export type FoundryApi = {
  list(): Promise<FoundryResult>
  save(input: FoundryDraft): Promise<FoundryResult>
  remove(revision: string): Promise<FoundryResult>
  test(input: FoundryDraft, id: string): Promise<FoundryResult>
  cancel(id: string): Promise<void>
  discovery?: FoundryDeploymentDiscoveryApi
}
