import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

export const anthropicPayload = lazyZodSchema(() => {
  const text = z.object({ type: z.literal('text'), text: z.string() })
  const result = z.object({
    type: z.literal('tool_result'),
    tool_use_id: z.string().min(1),
    content: z.union([z.string(), z.array(text)]).optional(),
    is_error: z.boolean().optional()
  })
  const use = z.object({
    type: z.literal('tool_use'),
    id: z.string().min(1),
    name: z.string().min(1),
    input: z.record(z.string(), z.unknown())
  })
  return z.object({
    model: z.uuid(),
    stream: z.literal(true),
    max_tokens: z.number().int().positive().max(8192),
    system: z.union([z.string(), z.array(text)]).optional(),
    messages: z.array(
      z.discriminatedUnion('role', [
        z.object({
          role: z.literal('user'),
          content: z.union([z.string(), z.array(z.union([text, result]))])
        }),
        z.object({
          role: z.literal('assistant'),
          content: z.union([z.string(), z.array(z.union([text, use]))])
        })
      ])
    ),
    tools: z
      .array(
        z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          input_schema: z.looseObject({ type: z.literal('object') })
        })
      )
      .optional(),
    tool_choice: z
      .union([
        z.object({ type: z.enum(['auto', 'any', 'none']) }),
        z.object({ type: z.literal('tool'), name: z.string().min(1) })
      ])
      .optional()
  })
})
