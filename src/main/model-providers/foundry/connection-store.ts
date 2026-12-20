import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  FOUNDRY_PROVIDER,
  type FoundryState,
  type FoundryWire
} from '../../../shared/model-providers/foundry-connection'
import { inCredentialFileOrder, stageCredentialFile } from '../../credentials/credential-file-io'
import { FoundryError } from './foundry-error'
import { readAzureCliToken, type FoundryTokenSource } from './entra-credential'
import { FoundryEntraCache } from './entra-token-cache'
import { resolveFoundryTokenIdentity, type FoundryTokenIdentityResolver } from './azure-cli-profile'
import type { FoundryEntraAuth } from './entra-auth-schema'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import {
  foundryDraftSchema,
  foundryEnvelopeSchema,
  foundrySealedSchema,
  foundrySecretStore,
  publicFoundryConnection,
  type FoundryEnvelope
} from './connection-store-schema'

type FoundryAuthorization =
  | { kind: 'api-key'; key: string }
  | { kind: 'entra'; token: string; onUnauthorized?: () => void }

export type FoundryTarget = {
  endpoint: string
  deployment: string
  wire: FoundryWire
  authorize(signal: AbortSignal): Promise<FoundryAuthorization>
}

let desktopStore: { path: string; store: FoundryStore } | undefined

export function desktopFoundryStore() {
  const path = join(getAppEnvironment().getPath('userData'), 'foundry', 'responses.json')
  if (desktopStore?.path !== path) {
    desktopStore?.store.clearTokens()
    desktopStore = { path, store: new FoundryStore(path) }
  }
  return desktopStore.store
}

export async function availableFoundryConnection() {
  return hasAppEnvironment() ? desktopFoundryStore().available() : null
}

export async function filterFoundryCatalog(
  catalog: AgentSessionModelCatalogResult,
  liveModelIds?: ReadonlySet<string>
): Promise<AgentSessionModelCatalogResult> {
  const isFoundry = (id: string) => id.startsWith(`${FOUNDRY_PROVIDER}/`)
  if (catalog.origin === 'unknown' || !catalog.models.some((row) => isFoundry(row.id))) {
    return catalog
  }
  const active = await availableFoundryConnection()
  const selected = active ? `${FOUNDRY_PROVIDER}/${active.id}` : null
  return {
    ...catalog,
    models: catalog.models.filter(
      ({ id }) => !isFoundry(id) || (id === selected && (!liveModelIds || liveModelIds.has(id)))
    )
  }
}

export class FoundryStore {
  private readonly tokens: FoundryEntraCache

  constructor(
    private readonly path: string,
    private readonly tokenSource: FoundryTokenSource = readAzureCliToken,
    private readonly identityResolver: FoundryTokenIdentityResolver = resolveFoundryTokenIdentity
  ) {
    this.tokens = new FoundryEntraCache(tokenSource)
  }

  clearTokens() {
    this.tokens.clear()
  }

  private async read() {
    try {
      return foundryEnvelopeSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return null
      }
      throw new FoundryError('storage')
    }
  }

  async list(): Promise<FoundryState> {
    const data = await this.read()
    return {
      revision: data?.revision ?? null,
      connection: publicFoundryConnection(data?.entry)
    }
  }

  async available() {
    try {
      const data = await this.read()
      if (!data?.entry) {
        return null
      }
      await this.unlock(data)
      return publicFoundryConnection(data.entry)
    } catch {
      return null
    }
  }

  private async unlock(
    data: FoundryEnvelope | null
  ): Promise<{ kind: 'api-key'; key: string } | FoundryEntraAuth> {
    try {
      if (!data?.entry?.ciphertext) {
        throw new FoundryError('storage')
      }
      const store = foundrySecretStore()
      const cipher = Buffer.from(data.entry.ciphertext, 'base64')
      const raw = store.decryptStringAsync
        ? await store.decryptStringAsync(cipher)
        : store.decryptString(cipher)
      const value = foundrySealedSchema.parse(JSON.parse(raw))
      const current = data.entry.connection
      if (
        value.revision === data.revision &&
        value.connection.id === current.id &&
        value.connection.endpoint === current.endpoint &&
        value.connection.deployment === current.deployment &&
        value.connection.wire === current.wire
      ) {
        if ('auth' in data.entry) {
          if (
            value.auth?.scope === data.entry.auth.scope &&
            JSON.stringify(value.auth.identity) === JSON.stringify(data.entry.auth.identity) &&
            !value.apiKey
          ) {
            return value.auth
          }
        } else if (value.apiKey && !value.auth) {
          return { kind: 'api-key', key: value.apiKey }
        }
      }
    } catch {
      throw new FoundryError('storage')
    }
    throw new FoundryError('storage')
  }

  private async confirmRevision(revision: string | null, signal: AbortSignal) {
    const state = await this.list()
    signal.throwIfAborted()
    if (state.revision !== revision) {
      throw new FoundryError('conflict')
    }
    return state
  }

  async resolve(id: string): Promise<FoundryTarget> {
    const data = await this.read()
    if (!data?.entry || data.entry.connection.id !== id) {
      throw new FoundryError('removed')
    }
    const { entry, revision } = data
    return {
      ...entry.connection,
      authorize: async (signal) => {
        await this.confirmRevision(revision, signal)
        const credential = await this.unlock(data)
        if (credential.kind === 'api-key') {
          await this.confirmRevision(revision, signal)
          return credential
        }
        const identity = await this.identityResolver(credential.identity, signal)
        const token = await this.tokens.get(revision, credential.scope, identity, signal)
        await this.confirmRevision(revision, signal)
        return {
          kind: 'entra',
          token: token.token,
          onUnauthorized: () => this.tokens.invalidate(token)
        }
      }
    }
  }

  async prepare(input: unknown, signal = new AbortController().signal) {
    signal.throwIfAborted()
    const parsed = foundryDraftSchema.safeParse(input)
    if (!parsed.success) {
      const [field, authField] = parsed.error.issues[0]?.path ?? []
      throw new FoundryError(
        field === 'endpoint'
          ? 'endpoint'
          : field === 'deployment'
            ? 'deployment'
            : field === 'auth' && authField === 'apiKey'
              ? 'key'
              : field === 'auth' && authField === 'scope'
                ? 'entra-scope'
                : 'invalid'
      )
    }
    const value = parsed.data
    const data = await this.read()
    if ((data?.revision ?? null) !== value.revision) {
      throw new FoundryError('conflict')
    }
    const previous = publicFoundryConnection(data?.entry)
    const url = new URL(value.endpoint).origin
    const sameHost = previous && previous.endpoint === url
    const next = {
      endpoint: url,
      deployment: value.deployment,
      wire: value.wire,
      id:
        sameHost && previous.deployment === value.deployment && previous.wire === value.wire
          ? previous.id
          : randomUUID()
    }
    if (value.auth.kind === 'entra') {
      if (value.auth.identity && value.auth.identity.kind !== 'default') {
        await this.identityResolver(value.auth.identity, signal)
      }
      return { connection: next, auth: value.auth, revision: value.revision }
    }
    if (!value.auth.apiKey && (!sameHost || previous.auth.kind !== 'api-key')) {
      throw new FoundryError('key')
    }
    const saved = value.auth.apiKey ? undefined : await this.unlock(data)
    const key = value.auth.apiKey || (saved?.kind === 'api-key' ? saved.key : '')
    if (!key) {
      throw new FoundryError('key')
    }
    return { connection: next, apiKey: key, revision: value.revision }
  }

  async prepareTest(input: unknown, signal = new AbortController().signal) {
    const draft = await this.prepare(input, signal)
    const target: FoundryTarget = {
      ...draft.connection,
      authorize: async (signal) => {
        signal.throwIfAborted()
        const auth: FoundryAuthorization = draft.auth
          ? {
              kind: 'entra',
              token: (
                await this.tokenSource(
                  draft.auth.scope,
                  signal,
                  await this.identityResolver(draft.auth.identity, signal)
                )
              ).token
            }
          : { kind: 'api-key', key: draft.apiKey }
        await this.confirmRevision(draft.revision, signal)
        return auth
      }
    }
    return { target, revision: draft.revision }
  }

  // Publish the public fields and their bound ciphertext in a single private file swap.
  private async write(data: FoundryEnvelope): Promise<FoundryState> {
    await stageCredentialFile(this.path, JSON.stringify(data), {
      createDirectory: true,
      durable: true,
      requirePrivateWindowsFile: true
    })
    this.clearTokens()
    return { revision: data.revision, connection: publicFoundryConnection(data.entry) }
  }

  save(input: unknown) {
    return inCredentialFileOrder(this.path, async () => {
      const next = await this.prepare(input)
      const revision = randomUUID()
      const store = foundrySecretStore()
      const raw = JSON.stringify({ ...next, schemaVersion: 1, revision })
      const cipher = store.encryptStringAsync
        ? await store.encryptStringAsync(raw)
        : store.encryptString(raw)
      const data = foundryEnvelopeSchema.parse({
        schemaVersion: 1,
        revision,
        entry: {
          connection: next.connection,
          ciphertext: cipher.toString('base64'),
          ...(next.auth ? { auth: next.auth } : {})
        }
      })
      const verified = await this.unlock(data)
      if (verified.kind === 'api-key' && verified.key !== next.apiKey) {
        throw new FoundryError('storage')
      }
      return this.write(data)
    })
  }

  remove(revision: unknown) {
    return inCredentialFileOrder(this.path, async () => {
      const data = await this.read()
      if (!data?.entry || data.revision !== revision) {
        throw new FoundryError('conflict')
      }
      return this.write({ schemaVersion: 1, revision: randomUUID(), entry: null })
    })
  }
}
