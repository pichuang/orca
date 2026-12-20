import { randomUUID } from 'node:crypto'
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  FoundryDraft,
  FoundryIdentitySelection,
  FoundryTokenScope
} from '../../../shared/model-providers/foundry-connection'
import {
  getSecretStore,
  hasSecretStore,
  setSecretStore,
  _resetSecretStoreForTests,
  type SecretStore
} from '../../../shared/secure-storage/secret-store'
import { FoundryStore } from './connection-store'
import type { FoundryTokenIdentity } from './azure-cli-profile'

const previous = hasSecretStore() ? getSecretStore() : null
afterEach(() => {
  if (previous) {
    setSecretStore(previous)
  } else {
    _resetSecretStoreForTests()
  }
})

function keychain(): SecretStore {
  const secrets = new Map<string, string>()
  return {
    describeSealing: () => ({ kind: 'os-keychain' }),
    describeProtectionGap: () => null,
    isEncryptionAvailable: () => true,
    encryptString(raw) {
      const id = randomUUID()
      secrets.set(id, raw)
      return Buffer.from(id)
    },
    decryptString(cipher) {
      return secrets.get(cipher.toString()) ?? ''
    }
  }
}

it('keeps the previous sealed revision on failed rotation and rejects credential rebinding', async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), 'orca-foundry-'))
  const path = join(directory.path, 'connection.json')
  const store = new FoundryStore(path)
  const fake = keychain()
  const draft = {
    revision: null,
    endpoint: 'https://example.services.ai.azure.com/openai/v1/',
    deployment: 'test-gpt',
    auth: { kind: 'api-key', apiKey: randomUUID() }
  } satisfies FoundryDraft
  setSecretStore({ ...fake, mockKeychain: () => true })
  await expect(store.save(draft)).rejects.toThrow()
  setSecretStore({ ...fake, describeSealing: () => ({ kind: 'none', reason: 'basic_text' }) })
  await expect(store.save(draft)).rejects.toThrow()
  setSecretStore(fake)
  for (const endpoint of [
    'http://example.openai.azure.com',
    'https://example.openai.azure.com.evil.invalid',
    'https://example.openai.azure.com/api/projects/chat',
    'https://user@example.openai.azure.com',
    'https://example.openai.azure.com/openai/v1/?api-version=old'
  ]) {
    await expect(store.save({ ...draft, endpoint })).rejects.toMatchObject({ code: 'endpoint' })
  }
  const saved = await store.save(draft)
  const file = await readFile(path, 'utf8')
  expect(file).not.toContain(draft.auth.apiKey)
  expect(JSON.stringify(saved)).not.toContain(draft.auth.apiKey)
  expect(saved.connection?.endpoint).toBe('https://example.services.ai.azure.com')
  const update = { ...draft, revision: saved.revision }
  setSecretStore({
    ...fake,
    encryptString() {
      throw new Error('locked')
    }
  })
  await expect(
    store.save({ ...update, auth: { ...draft.auth, apiKey: randomUUID() } })
  ).rejects.toThrow()
  expect(await readFile(path, 'utf8')).toBe(file)
  setSecretStore(fake)
  const id = saved.connection!.id
  const authorize = async () => (await store.resolve(id)).authorize(new AbortController().signal)
  expect(await authorize()).toEqual({ kind: 'api-key', key: draft.auth.apiKey })
  await expect(
    store.prepare({
      ...update,
      endpoint: 'https://another.openai.azure.com',
      auth: { ...draft.auth, apiKey: '' }
    })
  ).rejects.toMatchObject({ code: 'key' })
  await writeFile(path, file.replace('example.services.ai.azure.com', 'another.openai.azure.com'))
  await expect(authorize()).rejects.toMatchObject({ code: 'storage' })
  await expect(
    store.save({
      ...update,
      endpoint: 'https://another.openai.azure.com',
      auth: { ...draft.auth, apiKey: '' }
    })
  ).rejects.toMatchObject({ code: 'storage' })
})

it('serializes revisions and revokes old deployment IDs even when a name is reused', async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), 'orca-foundry-'))
  setSecretStore(keychain())
  const store = new FoundryStore(join(directory.path, 'connection.json'))
  const draft = {
    revision: null,
    endpoint: 'https://example.openai.azure.com',
    deployment: 'demo',
    auth: { kind: 'api-key', apiKey: randomUUID() }
  } satisfies FoundryDraft
  const [first, second] = await Promise.allSettled([store.save(draft), store.save(draft)])
  expect(first.status).toBe('fulfilled')
  expect(second.status).toBe('rejected')
  const saved = await store.list()
  setSecretStore(keychain())
  expect(await store.available()).toBeNull()
  const replacement = await store.save({
    ...draft,
    auth: { ...draft.auth, apiKey: randomUUID() },
    revision: saved.revision
  })
  expect(await store.available()).toEqual(saved.connection)
  setSecretStore(keychain())
  const empty = await store.remove(replacement.revision)
  const next = await store.save({ ...draft, revision: empty.revision })
  expect(saved.connection?.id).not.toBe(next.connection?.id)
  await expect(store.resolve(saved.connection!.id)).rejects.toMatchObject({ code: 'removed' })
})

it('keeps Entra tokens out of settings and refreshes a shared token before expiry or after a scope change', async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), 'orca-foundry-'))
  const path = join(directory.path, 'connection.json')
  const scopes: FoundryTokenScope[] = []
  const defaultIdentity: FoundryTokenIdentity = {
    kind: 'default',
    tenantId: 'd83c8ad5-3408-4e31-b996-b4037139c39b',
    subscriptionId: '95e8a482-693e-42a8-9034-d9ec8f501287',
    userFingerprint: 'profile-fingerprint'
  }
  const store = new FoundryStore(
    path,
    async (scope) => {
      scopes.push(scope)
      return { token: `memory-only-${scopes.length}`, expiresAt: Date.now() + 90000 }
    },
    async () => defaultIdentity
  )
  setSecretStore(keychain())
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const draft = {
      revision: null,
      endpoint: 'https://example.openai.azure.com',
      deployment: 'demo',
      auth: { kind: 'entra', scope: 'https://cognitiveservices.azure.com/.default' }
    } satisfies FoundryDraft
    const saved = await store.save(draft)
    expect(await store.available()).toEqual(saved.connection)
    expect(scopes).toEqual([])
    const initialFile = await readFile(path, 'utf8')
    const id = saved.connection!.id
    const signal = new AbortController().signal
    const target = await store.resolve(id)
    expect(
      (await Promise.all([target.authorize(signal), target.authorize(signal)])).map(
        (auth) => auth.kind === 'entra' && auth.token
      )
    ).toEqual(['memory-only-1', 'memory-only-1'])
    expect(await readFile(path, 'utf8')).toBe(initialFile)
    expect(JSON.stringify(await store.list())).not.toContain('memory-only-')
    vi.setSystemTime(Date.now() + 31000)
    const refreshed = await target.authorize(signal)
    expect(refreshed).toMatchObject({ kind: 'entra', token: 'memory-only-2' })
    if ('onUnauthorized' in refreshed) {
      refreshed.onUnauthorized?.()
    }
    expect(await target.authorize(signal)).toMatchObject({ kind: 'entra', token: 'memory-only-3' })
    const updated = await store.save({
      ...draft,
      revision: saved.revision,
      auth: { kind: 'entra', scope: 'https://ai.azure.com/.default' }
    })

    await expect(target.authorize(signal)).rejects.toMatchObject({ code: 'conflict' })
    const current = await store.resolve(id)
    expect(await current.authorize(signal)).toMatchObject({ kind: 'entra', token: 'memory-only-4' })
    expect(scopes).toEqual([
      'https://cognitiveservices.azure.com/.default',
      'https://cognitiveservices.azure.com/.default',
      'https://cognitiveservices.azure.com/.default',
      'https://ai.azure.com/.default'
    ])
    expect(await readFile(path, 'utf8')).not.toContain('memory-only-')
    const updatedFile = await readFile(path, 'utf8')
    await writeFile(path, updatedFile.replace('example.openai.azure.com', 'other.openai.azure.com'))
    await expect((await store.resolve(id)).authorize(signal)).rejects.toMatchObject({
      code: 'storage'
    })
    await writeFile(path, updatedFile)
    await store.remove(updated.revision)
    await expect(current.authorize(signal)).rejects.toMatchObject({ code: 'conflict' })
  } finally {
    store.clearTokens()
    vi.useRealTimers()
  }
})

it('persists only an opaque profile selection and resolves it before requesting a token', async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), 'orca-foundry-'))
  const path = join(directory.path, 'connection.json')
  const subscriptionId = '95e8a482-693e-42a8-9034-d9ec8f501287'
  const tenantId = 'd83c8ad5-3408-4e31-b996-b4037139c39b'
  const selection: FoundryIdentitySelection = {
    kind: 'subscription',
    reference: `sub_${'a'.repeat(64)}`
  }
  const identity: FoundryTokenIdentity = {
    kind: 'subscription',
    subscriptionId,
    tenantId,
    userFingerprint: 'profile-fingerprint'
  }
  const usedIdentities: FoundryTokenIdentity[] = []
  const resolveIdentity = async (value?: FoundryIdentitySelection) => {
    if (value?.kind !== 'subscription' || value.reference !== selection.reference) {
      throw new Error('Unavailable profile selection')
    }
    return identity
  }
  const store = new FoundryStore(
    path,
    async (_scope, _signal, selectedIdentity) => {
      usedIdentities.push(selectedIdentity)
      return { token: 'memory-only-token', expiresAt: Date.now() + 90000 }
    },
    resolveIdentity
  )
  setSecretStore(keychain())

  const saved = await store.save({
    revision: null,
    endpoint: 'https://example.openai.azure.com',
    deployment: 'demo',
    auth: {
      kind: 'entra',
      scope: 'https://ai.azure.com/.default',
      identity: selection
    }
  })
  const contents = await readFile(path, 'utf8')
  expect(contents).not.toContain(subscriptionId)
  expect(contents).not.toContain(tenantId)
  expect(contents).not.toContain('memory-only-token')
  expect(JSON.stringify(await store.list())).not.toContain(subscriptionId)
  expect(JSON.stringify(await store.list())).not.toContain(tenantId)
  expect((await store.list()).connection?.auth).toMatchObject({ identity: selection })

  const token = await (
    await store.resolve(saved.connection!.id)
  ).authorize(new AbortController().signal)
  expect(token).toMatchObject({ kind: 'entra', token: 'memory-only-token' })
  expect(usedIdentities).toEqual([identity])
  await expect(
    store.save({
      revision: saved.revision,
      endpoint: 'https://example.openai.azure.com',
      deployment: 'demo',
      auth: {
        kind: 'entra',
        scope: 'https://ai.azure.com/.default',
        identity: { kind: 'subscription', reference: `sub_${'b'.repeat(64)}` }
      }
    })
  ).rejects.toThrow()
})

it('requires explicit approval to reseal legacy Entra metadata and rotates the model ID when its API changes', async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), 'orca-foundry-'))
  setSecretStore(keychain())
  const path = join(directory.path, 'connection.json')
  const id = randomUUID()
  const revision = randomUUID()
  const connection = { id, endpoint: 'https://example.openai.azure.com', deployment: 'demo' }
  const auth = { kind: 'entra', scope: 'https://cognitiveservices.azure.com/.default' } as const
  await writeFile(path, JSON.stringify({ schemaVersion: 1, revision, entry: { connection, auth } }))
  const store = new FoundryStore(path)
  expect((await store.list()).connection).toMatchObject({ id, wire: 'openai-responses' })
  await expect(
    (await store.resolve(id)).authorize(new AbortController().signal)
  ).rejects.toMatchObject({ code: 'storage' })
  const next = await store.save({
    endpoint: connection.endpoint,
    deployment: connection.deployment,
    auth,
    revision,
    wire: 'openai-chat-completions'
  })
  expect(next.connection?.id).not.toBe(id)
  await expect(store.resolve(id)).rejects.toMatchObject({ code: 'removed' })
  expect(await store.available()).toMatchObject({ wire: 'openai-chat-completions' })
})

it('binds Claude Messages to the configured Foundry resource without guessing another host', async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), 'orca-foundry-'))
  const store = new FoundryStore(join(directory.path, 'connection.json'))
  const draft = {
    wire: 'anthropic-messages',
    deployment: 'claude-demo',
    auth: { kind: 'api-key', apiKey: 'example' },
    revision: null
  }
  for (const endpoint of [
    'https://example.openai.azure.com',
    'https://example.services.ai.azure.com/openai/v1',
    'https://example.services.ai.azure.com/anthropic/v1/messages?version=2023-06-01'
  ]) {
    await expect(store.prepareTest({ ...draft, endpoint })).rejects.toMatchObject({
      code: 'endpoint'
    })
  }
  const { target } = await store.prepareTest({
    ...draft,
    endpoint: 'https://example.services.ai.azure.com/anthropic/v1/messages'
  })
  expect(target).toMatchObject({
    endpoint: 'https://example.services.ai.azure.com',
    wire: 'anthropic-messages'
  })
})
