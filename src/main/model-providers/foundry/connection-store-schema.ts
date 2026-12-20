import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  DEFAULT_FOUNDRY_WIRE,
  FOUNDRY_WIRES,
  type FoundryConnection,
  type FoundryWire
} from '../../../shared/model-providers/foundry-connection'
import { requireEncryptedSecretStore } from '../../credentials/project-secrets/project-secret-sealing'
import { FoundryError } from './foundry-error'
import { foundryEntraAuthSchema } from './entra-auth-schema'

const endpoints = {
  openai:
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:services\.ai|openai)\.azure\.com(?:\/openai\/v1)?\/?$/i,
  anthropic:
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.services\.ai\.azure\.com(?:\/anthropic\/v1(?:\/messages)?)?\/?$/i
}
function supportsEndpoint({ endpoint, wire }: { endpoint: string; wire: FoundryWire }) {
  return endpoints[wire === 'anthropic-messages' ? 'anthropic' : 'openai'].test(endpoint)
}
const endpoint = lazyZodSchema(() => z.string().max(256))
const deployment = lazyZodSchema(() => z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/))
const apiKey = lazyZodSchema(() =>
  z
    .string()
    .max(4096)
    .regex(/^[!-~]+$/)
)
export const foundryDraftSchema = lazyZodSchema(() =>
  z
    .strictObject({
      endpoint,
      deployment,
      wire: z.enum(FOUNDRY_WIRES).default(DEFAULT_FOUNDRY_WIRE),
      auth: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('api-key'), apiKey: z.union([apiKey, z.literal('')]) }),
        foundryEntraAuthSchema
      ]),
      revision: z.uuid().nullable()
    })
    .refine(supportsEndpoint, { path: ['endpoint'] })
)
const connection = lazyZodSchema(() =>
  z
    .strictObject({
      endpoint,
      deployment,
      id: z.uuid(),
      wire: z.enum(FOUNDRY_WIRES).default(DEFAULT_FOUNDRY_WIRE)
    })
    .refine(supportsEndpoint, { path: ['endpoint'] })
)
const entry = lazyZodSchema(() =>
  z.union([
    z.strictObject({ connection, ciphertext: z.base64().min(1) }),
    z.strictObject({
      connection,
      auth: foundryEntraAuthSchema,
      ciphertext: z.base64().min(1).optional()
    })
  ])
)
export const foundryEnvelopeSchema = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    entry: entry.nullable()
  })
)
export const foundrySealedSchema = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    connection,
    apiKey: apiKey.optional(),
    auth: foundryEntraAuthSchema.optional()
  })
)

export type FoundryEnvelope = z.infer<typeof foundryEnvelopeSchema>
export type FoundryEntry = z.infer<typeof entry>
export type FoundrySealed = z.infer<typeof foundrySealedSchema>

export function publicFoundryConnection(value?: FoundryEntry | null): FoundryConnection | null {
  return value
    ? { ...value.connection, auth: 'auth' in value ? value.auth : { kind: 'api-key' } }
    : null
}

export function foundrySecretStore() {
  const store = requireEncryptedSecretStore()
  if (store.describeSealing?.().kind !== 'os-keychain' || store.mockKeychain?.()) {
    throw new FoundryError('storage')
  }
  return store
}
