import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type {
  FoundryConnection,
  FoundryFailure,
  FoundryState
} from '../../../shared/model-providers/foundry-connection'
import { inCredentialFileOrder, stageCredentialFile } from '../../credentials/credential-file-io'
import { requireEncryptedSecretStore } from '../../credentials/project-secrets/project-secret-sealing'

export class FoundryError extends Error {
  constructor(
    readonly code: FoundryFailure,
    readonly status?: number,
    readonly retryAfter?: string
  ) {
    super(code)
  }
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
const draft = lazyZodSchema(() =>
  z.strictObject({
    endpoint,
    deployment,
    apiKey: z.union([apiKey, z.literal('')]),
    revision: z.uuid().nullable()
  })
)
const connection = lazyZodSchema(() => z.strictObject({ endpoint, deployment, id: z.uuid() }))
const envelope = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    entry: z.strictObject({ connection, ciphertext: z.base64().min(1) }).nullable()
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

function vault() {
  const store = requireEncryptedSecretStore()
  if (store.describeSealing?.().kind !== 'os-keychain' || store.mockKeychain?.()) {
    throw new FoundryError('storage')
  }
  return store
}

export function desktopFoundryStore() {
  return new FoundryStore(
    join(getAppEnvironment().getPath('userData'), 'foundry', 'responses.json')
  )
}

export async function availableFoundryConnection() {
  return hasAppEnvironment() ? desktopFoundryStore().available() : null
}

export class FoundryStore {
  constructor(private readonly path: string) {}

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
    return { revision: data?.revision ?? null, connection: data?.entry?.connection ?? null }
  }

  async available() {
    try {
      const data = await this.read()
      if (!data?.entry) {
        return null
      }
      await this.unlock(data)
      return data.entry.connection
    } catch {
      return null
    }
  }

  private async unlock(data: z.infer<typeof envelope>) {
    if (!data.entry) {
      throw new FoundryError('missing')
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

  async resolve(id: string) {
    const data = await this.read()
    if (!data?.entry || data.entry.connection.id !== id) {
      throw new FoundryError('removed')
    }
    const key = await this.unlock(data).catch(() => {
      throw new FoundryError('storage')
    })
    if ((await this.list()).revision !== data.revision) {
      throw new FoundryError('conflict')
    }
    return { ...data.entry.connection, apiKey: key }
  }

  async prepare(input: unknown) {
    const parsed = draft.safeParse(input)
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      throw new FoundryError(
        field === 'endpoint'
          ? 'endpoint'
          : field === 'deployment'
            ? 'deployment'
            : field === 'apiKey'
              ? 'key'
              : 'invalid'
      )
    }
    const value = parsed.data
    const data = await this.read()
    if ((data?.revision ?? null) !== value.revision) {
      throw new FoundryError('conflict')
    }
    const previous = data?.entry?.connection
    const url = new URL(value.endpoint).origin
    const sameHost = previous && previous.endpoint === url
    if (!value.apiKey && !sameHost) {
      throw new FoundryError('key')
    }
    const key = value.apiKey || (data?.entry && (await this.unlock(data)))
    if (!key) {
      throw new FoundryError('key')
    }
    const next: FoundryConnection = {
      endpoint: url,
      deployment: value.deployment,
      id: sameHost && previous.deployment === value.deployment ? previous.id : randomUUID()
    }
    return {
      connection: next,
      apiKey: key,
      revision: value.revision
    }
  }

  // Publish the public fields and their bound ciphertext in a single private file swap.
  private async write(data: z.infer<typeof envelope>): Promise<FoundryState> {
    await stageCredentialFile(this.path, JSON.stringify(data), {
      createDirectory: true,
      durable: true,
      requirePrivateWindowsFile: true
    })
    return { revision: data.revision, connection: data.entry?.connection ?? null }
  }

  save(input: unknown) {
    return inCredentialFileOrder(this.path, async () => {
      const next = await this.prepare(input)
      const store = vault()
      const revision = randomUUID()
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
