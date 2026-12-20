import type { FoundryDiscoveryFailure } from '../../../shared/model-providers/foundry-deployment-discovery'

export class FoundryDiscoveryError extends Error {
  constructor(readonly code: FoundryDiscoveryFailure) {
    super(code)
  }
}
