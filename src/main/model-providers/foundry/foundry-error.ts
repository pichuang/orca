import type { FoundryFailure } from '../../../shared/model-providers/foundry-connection'

export class FoundryError extends Error {
  constructor(
    readonly code: FoundryFailure,
    readonly status?: number,
    readonly retryAfter?: string
  ) {
    super(code)
  }
}
