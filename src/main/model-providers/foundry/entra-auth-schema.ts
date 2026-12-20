import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { FOUNDRY_TOKEN_SCOPES } from '../../../shared/model-providers/foundry-connection'

export const foundryEntraAuthSchema = lazyZodSchema(() =>
  z.strictObject({
    kind: z.literal('entra'),
    scope: z.enum(FOUNDRY_TOKEN_SCOPES),
    identity: z
      .discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('default') }),
        z.strictObject({
          kind: z.literal('subscription'),
          reference: z.string().regex(/^sub_[a-f0-9]{64}$/)
        }),
        z.strictObject({
          kind: z.literal('tenant'),
          reference: z.string().regex(/^tenant_[a-f0-9]{64}$/)
        })
      ])
      .optional()
  })
)

export type FoundryEntraAuth = z.infer<typeof foundryEntraAuthSchema>
