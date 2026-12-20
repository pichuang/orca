import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  FOUNDRY_TOKEN_SCOPES,
  type FoundryConnection,
  type FoundryState
} from '../../../shared/model-providers/foundry-connection'
import { inCredentialFileOrder, stageCredentialFile } from '../../credentials/credential-file-io'
import { requireEncryptedSecretStore } from '../../credentials/project-secrets/project-secret-sealing'
import { FoundryError } from './foundry-error'
import { FoundryEntraCache, readAzureCliToken, type FoundryTokenSource } from './entra-credential'

type FoundryHeaders =
  | { headers: { 'api-key': string } }
  | { headers: { authorization: string }; onUnauthorized?: () => void }

export type FoundryTarget = {
  endpoint: string
  deployment: string
  authorize(signal: AbortSignal): Promise<FoundryHeaders>
}

const endpoint = lazyZodSchema(() =>
  z
    .string()
    .max(256)
    .regex(
      /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:services\.ai|openai)\.azure\.com(?:\/openai\/v1)?\/?$/i
    )
)
const deployment = lazyZodSchema(() => z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/))
const apiKey = lazyZodSchema(() =>
  z
    .string()
    .max(4096)
    .regex(/^[!-~]+$/)
)
const entraAuth = lazyZodSchema(() =>
  z.strictObject({ kind: z.literal('entra'), scope: z.enum(FOUNDRY_TOKEN_SCOPES) })
)
const draft = lazyZodSchema(() =>
  z.strictObject({
    endpoint,
    deployment,
    auth: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('api-key'), apiKey: z.union([apiKey, z.literal('')]) }),
      entraAuth
    ]),
    revision: z.uuid().nullable()
  })
)
const connection = lazyZodSchema(() => z.strictObject({ endpoint, deployment, id: z.uuid() }))
const entry = lazyZodSchema(() =>
  z.union([
    z.strictObject({ connection, ciphertext: z.base64().min(1) }),
    z.strictObject({ connection, auth: entraAuth })
  ])
)
const envelope = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    entry: entry.nullable()
  })
)
const sealed = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    connection,
    apiKey
  })
)

function publicConnection(value?: z.infer<typeof entry> | null): FoundryConnection | null {
  return value
    ? { ...value.connection, auth: 'auth' in value ? value.auth : { kind: 'api-key' } }
    : null
}

function vault() {
  const store = requireEncryptedSecretStore()
  if (store.describeSealing?.().kind !== 'os-keychain' || store.mockKeychain?.()) {
    throw new FoundryError('storage')
  }
  return store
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

export class FoundryStore {
  private readonly tokens: FoundryEntraCache

  constructor(
    private readonly path: string,
    private readonly tokenSource: FoundryTokenSource = readAzureCliToken
  ) {
    this.tokens = new FoundryEntraCache(tokenSource)
  }

  clearTokens() {
    this.tokens.clear()
  }

  private async read() {
    try {
      return envelope.parse(JSON.parse(await readFile(this.path, 'utf8')))
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return null
      }
      throw new FoundryError('storage')
    }
  }

  async list(): Promise<FoundryState> {
    const data = await this.read()
    return { revision: data?.revision ?? null, connection: publicConnection(data?.entry) }
  }

  async available() {
    try {
      const data = await this.read()
      if (!data?.entry) {
        return null
      }
      if ('ciphertext' in data.entry) {
        await this.unlock(data)
      }
      return publicConnection(data.entry)
    } catch {
      return null
    }
  }

  private async unlock(data: z.infer<typeof envelope> | null) {
    if (!data?.entry || !('ciphertext' in data.entry)) {
      throw new FoundryError('key')
    }
    const store = vault()
    const cipher = Buffer.from(data.entry.ciphertext, 'base64')
    const raw = store.decryptStringAsync
      ? await store.decryptStringAsync(cipher)
      : store.decryptString(cipher)
    const value = sealed.parse(JSON.parse(raw))
    const current = data.entry.connection
    if (
      value.revision !== data.revision ||
      value.connection.id !== current.id ||
      value.connection.endpoint !== current.endpoint ||
      value.connection.deployment !== current.deployment
    ) {
      throw new FoundryError('storage')
    }
    return value.apiKey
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
    if ('auth' in entry) {
      return {
        ...entry.connection,
        authorize: async (signal) => {
          await this.confirmRevision(revision, signal)
          const token = await this.tokens.get(revision, entry.auth.scope, signal)
          await this.confirmRevision(revision, signal)
          return {
            headers: { authorization: `Bearer ${token.token}` },
            onUnauthorized: () => this.tokens.invalidate(token)
          }
        }
      }
    }
    return {
      ...entry.connection,
      authorize: async (signal) => {
        const key = await this.unlock(data).catch(() => {
          throw new FoundryError('storage')
        })
        await this.confirmRevision(revision, signal)
        return { headers: { 'api-key': key } }
      }
    }
  }

  async prepare(input: unknown) {
    const parsed = draft.safeParse(input)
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
    const previous = publicConnection(data?.entry)
    const url = new URL(value.endpoint).origin
    const sameHost = previous && previous.endpoint === url
    const next = {
      endpoint: url,
      deployment: value.deployment,
      id: sameHost && previous.deployment === value.deployment ? previous.id : randomUUID()
    }
    if (value.auth.kind === 'entra') {
      return { connection: next, auth: value.auth, revision: value.revision }
    }
    if (!value.auth.apiKey && (!sameHost || previous.auth.kind !== 'api-key')) {
      throw new FoundryError('key')
    }
    const key = value.auth.apiKey || (await this.unlock(data))
    return { connection: next, apiKey: key, revision: value.revision }
  }

  async prepareTest(input: unknown) {
    const draft = await this.prepare(input)
    const target: FoundryTarget = {
      ...draft.connection,
      authorize: async (signal) => {
        signal.throwIfAborted()
        const auth: FoundryHeaders = draft.auth
          ? {
              headers: {
                authorization: `Bearer ${(await this.tokenSource(draft.auth.scope, signal)).token}`
              }
            }
          : { headers: { 'api-key': draft.apiKey } }
        await this.confirmRevision(draft.revision, signal)
        return auth
      }
    }
    return { target, revision: draft.revision }
  }

  // Publish the public fields and their bound ciphertext in a single private file swap.
  private async write(data: z.infer<typeof envelope>): Promise<FoundryState> {
    await stageCredentialFile(this.path, JSON.stringify(data), {
      createDirectory: true,
      durable: true,
      requirePrivateWindowsFile: true
    })
    this.clearTokens()
    return { revision: data.revision, connection: publicConnection(data.entry) }
  }

  save(input: unknown) {
    return inCredentialFileOrder(this.path, async () => {
      const next = await this.prepare(input)
      const revision = randomUUID()
      if (next.auth) {
        return this.write({
          schemaVersion: 1,
          revision,
          entry: { connection: next.connection, auth: next.auth }
        })
      }
      const store = vault()
      const raw = JSON.stringify({ ...next, schemaVersion: 1, revision })
      const cipher = store.encryptStringAsync
        ? await store.encryptStringAsync(raw)
        : store.encryptString(raw)
      const data = envelope.parse({
        schemaVersion: 1,
        revision,
        entry: { connection: next.connection, ciphertext: cipher.toString('base64') }
      })
      if ((await this.unlock(data)) !== next.apiKey) {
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
