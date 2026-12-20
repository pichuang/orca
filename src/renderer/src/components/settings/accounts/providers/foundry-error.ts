import type { Translate } from '@/i18n/use-translate'
import type { FoundryFailure } from '../../../../../../shared/model-providers/foundry-connection'

export function foundryError(error: FoundryFailure, t: Translate) {
  const failures: Record<FoundryFailure, string> = {
    invalid: t(
      'foundry.invalid',
      'Enter a public Azure resource URL and deployment name. A new resource requires a new API key.'
    ),
    storage: t(
      'foundry.storage',
      'Check that your OS keychain is unlocked and the saved connection is intact. Plaintext storage is disabled.'
    ),
    conflict: t(
      'foundry.conflict',
      'This connection changed. Reopen Settings before trying again.'
    ),
    unauthorized: t('foundry.unauthorized', 'Check the API key for this resource.'),
    forbidden: t(
      'foundry.forbidden',
      'Check API key access and network restrictions on the resource.'
    ),
    missing: t('foundry.missing', 'Check the resource URL, deployment name and Responses support.'),
    throttled: t(
      'foundry.throttled',
      'Rate or quota limit reached. Check your quota or try later.'
    ),
    dns: t('foundry.dns', 'This computer could not resolve the resource hostname.'),
    tls: t('foundry.tls', 'TLS verification failed. Check the certificate and network.'),
    timeout: t('foundry.timeout', 'The deployment test timed out.'),
    cancelled: t('foundry.cancelled', 'Test cancelled. The request may still be billed.'),
    network: t('foundry.network', 'Check the network connection from this computer.'),
    response: t(
      'foundry.response',
      'Unexpected response. Check GPT Responses support for this deployment.'
    )
  }
  return failures[error]
}
