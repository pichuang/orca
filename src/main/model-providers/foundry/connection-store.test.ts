import { randomUUID } from 'node:crypto'
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import {
  getSecretStore,
  hasSecretStore,
  setSecretStore,
  _resetSecretStoreForTests,
  type SecretStore
} from '../../../shared/secure-storage/secret-store'
import { FoundryStore } from './connection-store'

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
    apiKey: randomUUID()
  }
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
  expect(file).not.toContain(draft.apiKey)
  expect(JSON.stringify(saved)).not.toContain(draft.apiKey)
  expect(saved.connection?.endpoint).toBe('https://example.services.ai.azure.com')
  const update = { ...draft, revision: saved.revision }
  setSecretStore({
    ...fake,
    encryptString() {
      throw new Error('locked')
    }
  })
  await expect(store.save({ ...update, apiKey: randomUUID() })).rejects.toThrow()
  expect(await readFile(path, 'utf8')).toBe(file)
  setSecretStore(fake)
  const id = saved.connection!.id
  expect((await store.resolve(id)).apiKey).toBe(draft.apiKey)
  await expect(
    store.prepare({ ...update, endpoint: 'https://another.openai.azure.com', apiKey: '' })
  ).rejects.toMatchObject({ code: 'key' })
  await writeFile(path, file.replace('example.services.ai.azure.com', 'another.openai.azure.com'))
  await expect(store.resolve(id)).rejects.toMatchObject({ code: 'storage' })
  await expect(
    store.save({ ...update, endpoint: 'https://another.openai.azure.com', apiKey: '' })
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
    apiKey: randomUUID()
  }
  const [first, second] = await Promise.allSettled([store.save(draft), store.save(draft)])
  expect(first.status).toBe('fulfilled')
  expect(second.status).toBe('rejected')
  const saved = await store.list()
  setSecretStore(keychain())
  expect(await store.available()).toBeNull()
  const replacement = await store.save({ ...draft, apiKey: randomUUID(), revision: saved.revision })
  expect(await store.available()).toEqual(saved.connection)
  setSecretStore(keychain())
  const empty = await store.remove(replacement.revision)
  const next = await store.save({ ...draft, revision: empty.revision })
  expect(saved.connection?.id).not.toBe(next.connection?.id)
  await expect(store.resolve(saved.connection!.id)).rejects.toMatchObject({ code: 'removed' })
})
