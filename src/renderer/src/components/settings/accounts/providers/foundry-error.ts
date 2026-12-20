import { FOUNDRY_COPY } from '../../../../../../shared/host-copy/foundry-host-copy'
import type { Translate } from '@/i18n/use-translate'
import type {
  FoundryDiagnosticStage,
  FoundryFailure
} from '../../../../../../shared/model-providers/foundry-connection'

export function foundryError(error: FoundryFailure, t: Translate) {
  const failures: Record<FoundryFailure, string> = {
    invalid: t('foundry.error.invalid', 'Check the request and try a new Pi chat.'),
    endpoint: t('foundry.error.endpoint', 'Enter a supported HTTPS Azure resource URL.'),
    deployment: t('foundry.error.deployment', 'Enter the exact deployment name from Foundry.'),
    key: t('foundry.error.key', 'Enter an API key for this resource.'),
    storage: t(
      'foundry.error.storage',
      'Unlock your OS keychain and review and save the connection in Settings.'
    ),
    conflict: t(
      'foundry.error.conflict',
      'The connection changed. Reopen Settings to check the deployment.'
    ),
    unauthorized: t(
      'foundry.error.unauthorized',
      'Check the endpoint and deployment, then whether the resource allows API-key authentication, then verify the key. This 401 does not confirm that key authentication is disabled.'
    ),
    'entra-cli': t(
      'foundry.error.entraCli',
      'Install Azure CLI on this computer and make az available on PATH.'
    ),
    'entra-login': t(
      'foundry.error.entraLogin',
      'Run az login on this computer with an account in the resource tenant.'
    ),
    'entra-tenant': t(
      'foundry.error.entraTenant',
      'The Azure CLI account is not authorized in this tenant. Sign in to the resource tenant.'
    ),
    'entra-identity': t(
      'foundry.error.entraIdentity',
      'The saved Azure CLI identity selection is unavailable. Reopen Settings and choose an available profile entry.'
    ),
    'entra-token': t(
      'foundry.error.entraToken',
      'Azure CLI could not provide a token. Check your CLI version, sign-in and network.'
    ),
    'entra-scope': t(
      'foundry.error.entraScope',
      'Check that the token scope is supported by this resource and tenant.'
    ),
    'entra-unauthorized': t(
      'foundry.error.entraUnauthorized',
      'Check Azure CLI sign-in and tenant, then verify the token scope and data-plane role. This 401 does not confirm the cause.'
    ),
    'entra-role': t(
      'foundry.error.entraRole',
      'The service reported PermissionDenied. Check for Cognitive Services OpenAI User or an equivalent data-plane role.'
    ),
    'entra-forbidden': t(
      'foundry.error.entraForbidden',
      'The cause of this 403 is unconfirmed. Check the resource and deployment, then the data-plane role, then network restrictions.'
    ),
    'local-auth-disabled': t(
      'foundry.error.localAuthDisabled',
      'The service explicitly rejected key-based authentication. Use Microsoft Entra ID for this resource.'
    ),
    'network-acl': t(
      'foundry.error.networkAcl',
      'The resource denies network access. Connect from an allowed network or private endpoint.'
    ),
    forbidden: t(
      'foundry.error.forbidden',
      'The cause of this 403 is unconfirmed. Check the resource and deployment, then API-key access, then network restrictions.'
    ),
    missing: t(
      'foundry.error.missing',
      'Check the resource URL, deployment name and selected API.'
    ),
    removed: t(
      'foundry.error.removed',
      'Check the saved deployment and open a new Pi chat with Pi 1.10 or later.'
    ),
    throttled: t('foundry.error.throttled', 'Check your quota or try again later.'),
    dns: t('foundry.error.dns', 'Check the resource hostname and DNS settings.'),
    tls: t('foundry.error.tls', 'Check the TLS certificate and network settings.'),
    timeout: t(
      'foundry.error.timeout',
      'The request took too long. Check usage before trying again.'
    ),
    cancelled: t(
      'foundry.error.cancelled',
      'Operation cancelled. If inference had started, it may still be billed.'
    ),
    network: t('foundry.error.network', 'Check the network connection from this computer.'),
    server: t(
      'foundry.error.server',
      'Foundry could not process the request. Check service health and usage before trying again.'
    ),
    interrupted: t(
      'foundry.error.interrupted',
      'The response was interrupted. Check usage before trying again.'
    ),
    'bad-request': t(
      'foundry.error.badRequest',
      'Foundry rejected the request. Check the input and model options.'
    ),
    'chat-tools-reasoning': t(
      'foundry.error.chatToolsReasoning',
      'This GPT-6 reasoning deployment cannot use function tools or tool chats through Chat Completions. Select OpenAI Responses in Settings and start a new Pi chat.'
    ),
    'content-filter': t(
      'foundry.error.contentFilter',
      'Foundry blocked the request under its content policy.'
    ),
    'context-length': t('foundry.error.contextLength', 'The request exceeds the context window.'),
    incomplete: t(
      'foundry.error.incomplete',
      'The deployment responded, but did not complete the request.'
    ),
    response: t(
      'foundry.error.response',
      'Unexpected response. Check that the deployment supports the selected API.'
    )
  }
  return failures[error]
}

export function foundryChatDetail(detail: string | undefined, t: Translate) {
  if (!detail?.startsWith('Microsoft Foundry · ')) {
    return detail
  }
  const diagnostic =
    /(?:\. Diagnostic: stage=(configuration|authentication|network|inference|response)(?:; request-id=([A-Za-z0-9][A-Za-z0-9._:-]{0,127}))?)?$/.exec(
      detail
    )
  const cleanDetail = diagnostic ? detail.slice(0, diagnostic.index) : detail
  const match =
    /^Microsoft Foundry · (?:HTTP(\d{3}) )?(.+?)(?:\. Retry after (\d{1,6})s)?\.?$/.exec(
      cleanDetail
    )
  if (!match) {
    return detail
  }
  for (const [key, message] of Object.entries(FOUNDRY_COPY)) {
    if (message.slice(0, -1) === match[2] && isFailure(key)) {
      const status = match[1] ? ` HTTP ${match[1]}` : ''
      const wait = match[3]
        ? t('foundry.wait', 'Try again in {{seconds}} seconds.', { seconds: match[3] })
        : ''
      const stage =
        diagnostic?.[1] && isStage(diagnostic[1])
          ? t('foundry.diagnosticStage', 'Stage: {{stage}}', {
              stage: foundryStage(diagnostic[1], t)
            })
          : ''
      const requestId = diagnostic?.[2]
        ? t('foundry.requestId', 'Request ID: {{id}}', { id: diagnostic[2] })
        : ''
      return [
        `${t('foundry.brand', 'Microsoft Foundry')}${status}`,
        foundryError(key, t),
        wait,
        stage,
        requestId
      ]
        .filter(Boolean)
        .join(' ')
        .replace(/[.。]$/, '')
    }
  }
  return detail
}

export function foundryStage(stage: FoundryDiagnosticStage, t: Translate) {
  const labels: Record<FoundryDiagnosticStage, string> = {
    configuration: t('foundry.stage.configuration', 'Configuration'),
    authentication: t('foundry.stage.authentication', 'Authentication'),
    network: t('foundry.stage.network', 'Network'),
    inference: t('foundry.stage.inference', 'Inference'),
    response: t('foundry.stage.response', 'Response')
  }
  return labels[stage]
}

function isFailure(value: string): value is FoundryFailure {
  return Object.hasOwn(FOUNDRY_COPY, value)
}

function isStage(value: string): value is FoundryDiagnosticStage {
  return ['configuration', 'authentication', 'network', 'inference', 'response'].includes(value)
}
