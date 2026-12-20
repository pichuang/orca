export type FoundryConnection = {
  id: string
  endpoint: string
  deployment: string
}

export type FoundryState = { revision: string | null; connection: FoundryConnection | null }
export type FoundryDraft = Omit<FoundryConnection, 'id'> & {
  revision: string | null
  apiKey: string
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
  | 'forbidden'
  | 'missing'
  | 'throttled'
  | 'dns'
  | 'tls'
  | 'timeout'
  | 'cancelled'
  | 'network'
  | 'response'

export type FoundryResult = { state: FoundryState } | { error: FoundryFailure }
export type FoundryApi = {
  list(): Promise<FoundryResult>
  save(input: FoundryDraft): Promise<FoundryResult>
  remove(revision: string): Promise<FoundryResult>
  test(input: FoundryDraft, id: string): Promise<FoundryResult>
  cancel(id: string): Promise<void>
}
