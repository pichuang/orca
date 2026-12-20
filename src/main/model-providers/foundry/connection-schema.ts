import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  DEFAULT_FOUNDRY_WIRE,
  FOUNDRY_TOKEN_SCOPES,
  FOUNDRY_WIRES,
  type FoundryWire
} from '../../../shared/model-providers/foundry-connection'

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
const entraAuth = lazyZodSchema(() =>
  z.strictObject({ kind: z.literal('entra'), scope: z.enum(FOUNDRY_TOKEN_SCOPES) })
)
export const foundryDraft = lazyZodSchema(() =>
  z
    .strictObject({
      endpoint,
      deployment,
      wire: z.enum(FOUNDRY_WIRES).default(DEFAULT_FOUNDRY_WIRE),
      auth: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('api-key'), apiKey: z.union([apiKey, z.literal('')]) }),
        entraAuth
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
export const foundryEntry = lazyZodSchema(() =>
  z.union([
    z.strictObject({ connection, ciphertext: z.base64().min(1) }),
    z.strictObject({ connection, auth: entraAuth, ciphertext: z.base64().min(1).optional() })
  ])
)
export const foundryEnvelope = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    entry: foundryEntry.nullable()
  })
)
export const sealedFoundryConnection = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(1),
    revision: z.uuid(),
    connection,
    apiKey: apiKey.optional(),
    auth: entraAuth.optional()
  })
)
