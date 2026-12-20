import { Cloud } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  DEFAULT_FOUNDRY_WIRE,
  FOUNDRY_TOKEN_SCOPES,
  FOUNDRY_WIRES,
  type FoundryApi,
  type FoundryAuth,
  type FoundryFailure,
  type FoundryDraft,
  type FoundryState,
  type FoundryTokenScope,
  type FoundryWire
} from '../../../../../../shared/model-providers/foundry-connection'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { forgetHostModelCatalogSnapshots } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { SettingsSearchScope } from '../../section-layout/settings-section-search-context'
import { matchesSettingsSearch } from '../../search/settings-search'
import { foundryError } from './foundry-error'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { AccountProvider } from '../account-provider'
import { ACCOUNTS_SECTION_IDS, getAccountsFoundrySearchEntries } from '../accounts-search'

type Action = 'test' | 'save' | 'remove'
async function submit(api: FoundryApi, action: Action, draft: FoundryDraft, id: string) {
  try {
    if (action === 'test') {
      return await api.test(draft, id)
    }
    const result =
      action === 'save' ? await api.save(draft) : await api.remove(draft.revision ?? '')
    if ('state' in result) {
      forgetHostModelCatalogSnapshots({ kind: 'local' }, ['pi'])
    }
    return result
  } catch {
    return undefined
  }
}

export function FoundryConnectionsSection({ api }: { api?: FoundryApi }) {
  const t = useTranslate()
  const [state, setState] = useState<FoundryState>()
  const [endpoint, setEndpoint] = useState('')
  const [deployment, setDeployment] = useState('')
  const [wire, setWire] = useState<FoundryWire>(DEFAULT_FOUNDRY_WIRE)
  const [auth, setAuth] = useState<FoundryAuth['kind']>('api-key')
  const [apiKey, setKey] = useState('')
  const [scope, setScope] = useState<FoundryTokenScope>(FOUNDRY_TOKEN_SCOPES[0])
  const [busy, setBusy] = useState<Action | null>(null)
  const [error, setError] = useState<FoundryFailure>()
  const [status, setStatus] = useState('')
  const [confirm, setConfirm] = useState(false)
  const probe = useRef<string | null>(null)

  function populate(next: FoundryState) {
    setState(next)
    setEndpoint(next.connection?.endpoint ?? '')
    setDeployment(next.connection?.deployment ?? '')
    setWire(next.connection?.wire ?? DEFAULT_FOUNDRY_WIRE)
    const savedAuth = next.connection?.auth
    setAuth(savedAuth?.kind ?? 'api-key')
    setScope(savedAuth?.kind === 'entra' ? savedAuth.scope : FOUNDRY_TOKEN_SCOPES[0])
    setKey('')
  }
  useEffect(() => {
    if (!api) {
      return
    }
    let active = true
    void api
      .list()
      .then((result) => {
        if (!active) {
          return
        }
        if ('state' in result) {
          populate(result.state)
        } else {
          setError(result.error)
        }
      })
      .catch(() => {
        if (active) {
          setError('storage')
        }
      })
    return () => {
      active = false
      if (probe.current) {
        void api.cancel(probe.current)
      }
      probe.current = null
    }
  }, [api])

  function clearFeedback() {
    setStatus('')
    setError(undefined)
    setConfirm(false)
  }

  async function run(action: Action) {
    if (!state || !api || busy) {
      return
    }
    clearFeedback()
    setBusy(action)
    const draft: FoundryDraft = {
      endpoint: endpoint.trim(),
      deployment: deployment.trim(),
      wire,
      auth:
        auth === 'entra' ? { kind: 'entra', scope } : { kind: 'api-key', apiKey: apiKey.trim() },
      revision: state.revision
    }
    const id = createNonSecureContextUuid()
    if (action === 'test') {
      probe.current = id
    }
    const result = await submit(api, action, draft, id)
    if (action === 'test' && probe.current !== id) {
      return
    }
    probe.current = null
    setBusy(null)
    if (!result || 'error' in result) {
      setError(result?.error ?? 'storage')
      return
    }
    if (action !== 'test') {
      populate(result.state)
    }
    setStatus(
      action === 'test'
        ? t('foundry.tested', 'Deployment responded.')
        : action === 'save'
          ? t('foundry.saved', 'Saved. Open a new Pi chat to select this deployment.')
          : t('foundry.removed', 'Deployment removed. Open a new chat to select another model.')
    )
  }

  return (
    <AccountProvider
      id={ACCOUNTS_SECTION_IDS.foundry}
      name={t('foundry.brand', 'Microsoft Foundry')}
      title={
        <span className="flex items-center gap-2">
          <Cloud className="size-4" aria-hidden="true" />
          {t('foundry.brand', 'Microsoft Foundry')}
        </span>
      }
      current={state?.connection?.deployment}
      configured={!!state?.connection}
      description={
        api
          ? t(
              'foundry.description',
              'Use one Microsoft Foundry deployment in a new local Pi chat. Requires Pi 1.10 or later.'
            )
          : t('foundry.desktop', 'Available only on the local desktop outside WSL.')
      }
    >
      {api && (
        <form
          noValidate
          className="space-y-3 pb-4 text-foreground"
          onSubmit={(event) => {
            event.preventDefault()
            void run('save')
          }}
          onChange={clearFeedback}
        >
          <fieldset className="space-y-3" disabled={!state || !!busy}>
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
                disabled={!state || !!busy}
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
                disabled={!state || !!busy}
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
                  disabled={!state || !!busy}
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
                    state?.connection?.auth.kind === 'api-key'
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
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'foundry.billing',
              'Testing sends one short prompt and may incur charges. It does not include chat or workspace content.'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {confirm ? (
              <>
                <Button
                  type="button"
                  ref={(button) => button?.focus({ preventScroll: true })}
                  variant="destructive"
                  size="sm"
                  onClick={(event) => {
                    event.preventDefault()
                    void run('remove')
                  }}
                >
                  {t('foundry.confirm', 'Remove connection')}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setConfirm(false)}>
                  {t('foundry.cancel', 'Cancel')}
                </Button>
              </>
            ) : (
              <>
                <Button key="save" type="submit" size="sm" disabled={!state || !!busy}>
                  {t('foundry.save', 'Save')}
                </Button>
                {busy === 'test' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (probe.current) {
                        void api.cancel(probe.current)
                      }
                    }}
                  >
                    {t('foundry.stop', 'Cancel test')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!state || !!busy}
                    onClick={() => void run('test')}
                  >
                    {t('foundry.test', 'Test deployment')}
                  </Button>
                )}
                {state?.connection && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!!busy}
                    onClick={() => setConfirm(true)}
                  >
                    {t('foundry.remove', 'Remove')}
                  </Button>
                )}
              </>
            )}
          </div>
          {error ? (
            <p id="foundry-error" role="alert" className="text-settings-detail text-destructive">
              {foundryError(error, t)}
            </p>
          ) : (
            <p role="status" className="text-settings-detail text-muted-foreground">
              {status}
            </p>
          )}
        </form>
      )}
    </AccountProvider>
  )
}

export function renderFoundrySection(
  query: string,
  remote: boolean,
  target: { runtime: string },
  distro: string | null
) {
  const entries = getAccountsFoundrySearchEntries()
  const local = !remote && !distro && !isWebClientLocation() && target.runtime === 'host'
  return matchesSettingsSearch(query, entries) ? (
    <SettingsSearchScope key={local ? 'foundry' : 'foundry-disabled'} entries={entries}>
      <FoundryConnectionsSection api={local ? window.api.foundry : undefined} />
    </SettingsSearchScope>
  ) : null
}
