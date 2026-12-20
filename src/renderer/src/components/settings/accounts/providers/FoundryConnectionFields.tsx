import {
  FOUNDRY_TOKEN_SCOPES,
  FOUNDRY_WIRES,
  type FoundryAuth,
  type FoundryFailure,
  type FoundryState,
  type FoundryTokenScope,
  type FoundryWire
} from '../../../../../../shared/model-providers/foundry-connection'
import { useTranslate } from '@/i18n/use-translate'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function FoundryConnectionFields({
  endpoint,
  setEndpoint,
  deployment,
  setDeployment,
  wire,
  setWire,
  auth,
  setAuth,
  apiKey,
  setKey,
  scope,
  setScope,
  connection,
  disabled,
  error,
  clearFeedback
}: {
  endpoint: string
  setEndpoint: (value: string) => void
  deployment: string
  setDeployment: (value: string) => void
  wire: FoundryWire
  setWire: (value: FoundryWire) => void
  auth: FoundryAuth['kind']
  setAuth: (value: FoundryAuth['kind']) => void
  apiKey: string
  setKey: (value: string) => void
  scope: FoundryTokenScope
  setScope: (value: FoundryTokenScope) => void
  connection: FoundryState['connection']
  disabled: boolean
  error?: FoundryFailure
  clearFeedback: () => void
}) {
  const t = useTranslate()
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <div className="space-y-1">
        <Label htmlFor="foundry-url">{t('foundry.endpoint', 'Resource URL')}</Label>
        <Input
          id="foundry-url"
          type="url"
          autoComplete="off"
          spellCheck={false}
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
          placeholder={t('foundry.example', 'https://example.services.ai.azure.com')}
          aria-invalid={error === 'endpoint'}
          aria-describedby={error === 'endpoint' ? 'foundry-error' : undefined}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="foundry-model">{t('foundry.deployment', 'Deployment name')}</Label>
        <Input
          id="foundry-model"
          spellCheck={false}
          value={deployment}
          onChange={(event) => setDeployment(event.target.value)}
          aria-invalid={error === 'deployment'}
          aria-describedby={error === 'deployment' ? 'foundry-error' : undefined}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="foundry-wire">{t('foundry.wire', 'Model API')}</Label>
        <Select
          value={wire}
          onValueChange={(value) => {
            const selected = FOUNDRY_WIRES.find((option) => option === value)
            if (selected) {
              setWire(selected)
              clearFeedback()
            }
          }}
          disabled={disabled}
        >
          <SelectTrigger id="foundry-wire" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="openai-responses">
              {t('foundry.responses', 'OpenAI Responses')}
            </SelectItem>
            <SelectItem value="openai-chat-completions">
              {t('foundry.chatCompletions', 'OpenAI Chat Completions')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="foundry-auth">{t('foundry.auth', 'Authentication')}</Label>
        <Select
          value={auth}
          onValueChange={(value) => {
            if (value === 'api-key' || value === 'entra') {
              setAuth(value)
              setKey('')
              clearFeedback()
            }
          }}
          disabled={disabled}
        >
          <SelectTrigger id="foundry-auth" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="api-key">{t('foundry.key', 'API key')}</SelectItem>
            <SelectItem value="entra">{t('foundry.entra', 'Microsoft Entra ID')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {auth === 'entra' ? (
        <div className="space-y-1">
          <Label htmlFor="foundry-scope">{t('foundry.scope', 'Token scope')}</Label>
          <Select
            value={scope}
            onValueChange={(value) => {
              const selected = FOUNDRY_TOKEN_SCOPES.find((option) => option === value)
              if (selected) {
                setScope(selected)
                clearFeedback()
              }
            }}
            disabled={disabled}
          >
            <SelectTrigger
              id="foundry-scope"
              size="sm"
              className="w-full"
              aria-invalid={error === 'entra-scope' || error === 'entra-unauthorized'}
              aria-describedby={
                error === 'entra-scope' || error === 'entra-unauthorized'
                  ? 'foundry-entra-help foundry-error'
                  : 'foundry-entra-help'
              }
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FOUNDRY_TOKEN_SCOPES[0]}>
                {t('foundry.scopeCognitive', 'Azure Cognitive Services (default)')}
              </SelectItem>
              <SelectItem value={FOUNDRY_TOKEN_SCOPES[1]}>
                {t('foundry.scopeAi', 'Azure AI')}
              </SelectItem>
            </SelectContent>
          </Select>
          <p id="foundry-entra-help" className="text-settings-detail text-muted-foreground">
            {t(
              'foundry.entraHelp',
              'Uses your Azure CLI sign-in on this computer. Run az login before testing or chatting.'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-1">
          <Label htmlFor="foundry-key">{t('foundry.key', 'API key')}</Label>
          <Input
            id="foundry-key"
            type="password"
            autoComplete="new-password"
            value={apiKey}
            onChange={(event) => setKey(event.target.value)}
            placeholder={
              connection?.auth.kind === 'api-key'
                ? t('foundry.stored', 'Key saved · enter a new key to replace it')
                : undefined
            }
            aria-invalid={error === 'key' || error === 'unauthorized'}
            aria-describedby={
              error === 'key' || error === 'unauthorized' ? 'foundry-error' : undefined
            }
          />
        </div>
      )}
    </fieldset>
  )
}
