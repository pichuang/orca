import type { FoundryDiscoveryFailure } from '../../../../../../shared/model-providers/foundry-deployment-discovery'
import { useTranslate } from '@/i18n/use-translate'

export function FoundryDeploymentDiscoveryError({ error }: { error: FoundryDiscoveryFailure }) {
  const t = useTranslate()
  const messages: Record<FoundryDiscoveryFailure, string> = {
    forbidden: t('foundry.discovery.error.forbidden', 'Deployment discovery is unavailable here.'),
    'entra-cli': t('foundry.discovery.error.cli', 'Install Azure CLI on this computer.'),
    'entra-login': t('foundry.discovery.error.login', 'Sign in with Azure CLI, then try again.'),
    'entra-token': t(
      'foundry.discovery.error.token',
      'Azure CLI could not provide an ARM access token.'
    ),
    subscription: t(
      'foundry.discovery.error.subscription',
      'Choose an enabled subscription from your Azure CLI sign-in.'
    ),
    arm: t(
      'foundry.discovery.error.arm',
      'Azure Resource Manager denied or could not complete the request.'
    ),
    response: t(
      'foundry.discovery.error.response',
      'Azure returned an unsupported deployment response.'
    ),
    cancelled: t('foundry.discovery.error.cancelled', 'Deployment discovery was cancelled.')
  }
  return (
    <p role="alert" className="text-settings-detail text-destructive">
      {messages[error]}
    </p>
  )
}
