import type {
  FoundryDiagnostic,
  FoundryDiagnosticStage,
  FoundryFailure
} from '../../../shared/model-providers/foundry-connection'

function stageForFailure(code: FoundryFailure): FoundryDiagnosticStage {
  if (
    code.startsWith('entra-') ||
    code === 'local-auth-disabled' ||
    code === 'unauthorized' ||
    code === 'forbidden'
  ) {
    return 'authentication'
  }
  if (code === 'dns' || code === 'tls' || code === 'network' || code === 'network-acl') {
    return 'network'
  }
  if (code === 'incomplete' || code === 'response') {
    return 'response'
  }
  if (code === 'missing' || code === 'throttled' || code === 'server' || code === 'bad-request') {
    return 'inference'
  }
  return 'configuration'
}

export class FoundryError extends Error {
  constructor(
    readonly code: FoundryFailure,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
    readonly stage: FoundryDiagnosticStage = stageForFailure(code),
    readonly correlationId?: string
  ) {
    super(code)
  }

  diagnostic(): FoundryDiagnostic {
    return {
      stage: this.stage,
      failure: this.code,
      ...(this.status !== undefined ? { httpStatus: this.status } : {}),
      ...(this.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: this.retryAfterSeconds }
        : {}),
      ...(this.correlationId ? { correlationId: this.correlationId } : {})
    }
  }
}
