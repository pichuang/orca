import { Cloud } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  DEFAULT_FOUNDRY_WIRE,
  FOUNDRY_TOKEN_SCOPES,
  type FoundryApi,
  type FoundryAuth,
  type FoundryDiagnostic,
  type FoundryDraft,
  type FoundryIdentitySelection,
  type FoundryState,
  type FoundryTokenScope,
  type FoundryWire
} from '../../../../../../shared/model-providers/foundry-connection'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { SettingsSearchScope } from '../../section-layout/settings-section-search-context'
import { matchesSettingsSearch } from '../../search/settings-search'
import { FoundryActionButtons, type FoundryAction } from './foundry-action-buttons'
import { FoundryDiagnosticDetails } from './foundry-diagnostic-details'
import { foundryError } from './foundry-error'
import { FoundryWireSelect, foundryEndpointPlaceholder } from './FoundryWireSelect'
import { FoundryEntraFields } from './FoundryEntraFields'
import { FoundryDeploymentDiscovery } from './FoundryDeploymentDiscovery'
import { submitFoundryAction } from './foundry-connections-submit'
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
import { AccountProvider } from '../account-provider'
import { ACCOUNTS_SECTION_IDS, getAccountsFoundrySearchEntries } from '../accounts-search'

export function FoundryConnectionsSection({ api }: { api?: FoundryApi }) {
  const t = useTranslate()
  const [state, setState] = useState<FoundryState>()
  const [endpoint, setEndpoint] = useState('')
  const [deployment, setDeployment] = useState('')
  const [wire, setWire] = useState<FoundryWire>(DEFAULT_FOUNDRY_WIRE)
  const [auth, setAuth] = useState<FoundryAuth['kind']>('api-key')
  const [apiKey, setKey] = useState('')
  const [scope, setScope] = useState<FoundryTokenScope>(FOUNDRY_TOKEN_SCOPES[0])
  const [busy, setBusy] = useState<FoundryAction | null>(null)
  const [diagnostic, setDiagnostic] = useState<FoundryDiagnostic>()
  const error = diagnostic?.failure
  const [identityKind, setIdentityKind] = useState<FoundryIdentitySelection['kind']>('default')
  const [identityReference, setIdentityReference] = useState('')
  const [status, setStatus] = useState('')
  const [confirm, setConfirm] = useState(false)
  const probe = useRef<string | null>(null)
  const focusSaveAfterRemove = useRef(false)
  const removeButtonRef = useRef<HTMLButtonElement>(null)
  const saveButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (busy || !focusSaveAfterRemove.current) {
      return
    }
    focusSaveAfterRemove.current = false
    saveButtonRef.current?.focus({ preventScroll: true })
  }, [busy])
  function populate(next: FoundryState) {
    setState(next)
    setEndpoint(next.connection?.endpoint ?? '')
    setDeployment(next.connection?.deployment ?? '')
    setWire(next.connection?.wire ?? DEFAULT_FOUNDRY_WIRE)
    const savedAuth = next.connection?.auth
    setAuth(savedAuth?.kind ?? 'api-key')
    setScope(savedAuth?.kind === 'entra' ? savedAuth.scope : FOUNDRY_TOKEN_SCOPES[0])
    const identity = savedAuth?.kind === 'entra' ? savedAuth.identity : undefined
    setIdentityKind(identity?.kind ?? 'default')
    setIdentityReference(identity && identity.kind !== 'default' ? identity.reference : '')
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
          setDiagnostic(result.diagnostic ?? { stage: 'configuration', failure: result.error })
        }
      })
      .catch(() => {
        if (active) {
          setDiagnostic({ stage: 'configuration', failure: 'storage' })
        }
      })
    return () => {
      active = false
      if (probe.current) {
        void api.cancel(probe.current)
      }
      if (api.discovery) {
        void api.discovery.cancel()
      }
      probe.current = null
    }
  }, [api])

  function clearFeedback() {
    setStatus('')
    setDiagnostic(undefined)
    setConfirm(false)
  }

  function cancelRemoveConfirmation() {
    setConfirm(false)
    requestAnimationFrame(() => removeButtonRef.current?.focus({ preventScroll: true }))
  }

  async function run(action: FoundryAction) {
    if (!state || !api || busy) {
      return
    }
    if (
      action !== 'remove' &&
      auth === 'entra' &&
      identityKind !== 'default' &&
      !identityReference
    ) {
      setDiagnostic({ stage: 'configuration', failure: 'entra-identity' })
      return
    }
    clearFeedback()
    setBusy(action)
    const draft: FoundryDraft = {
      endpoint: endpoint.trim(),
      deployment: deployment.trim(),
      wire,
      auth:
        auth === 'entra'
          ? {
              kind: 'entra',
              scope,
              identity:
                identityKind === 'default'
                  ? { kind: 'default' }
                  : { kind: identityKind, reference: identityReference }
            }
          : { kind: 'api-key', apiKey: apiKey.trim() },
      revision: state.revision
    }
    const id = createNonSecureContextUuid()
    if (action === 'test' || action === 'check') {
      probe.current = id
    }
    const result = await submitFoundryAction(api, action, draft, id)
    if ((action === 'test' || action === 'check') && probe.current !== id) {
      return
    }
    probe.current = null
    if (!result || 'error' in result) {
      setBusy(null)
      setDiagnostic(
        result && 'error' in result
          ? (result.diagnostic ?? { stage: 'configuration', failure: result.error })
          : { stage: 'configuration', failure: 'storage' }
      )
      return
    }
    if (action !== 'test' && action !== 'check') {
      populate(result.state)
    }
    if (action === 'check') {
      setStatus(
        draft.auth.kind === 'entra'
          ? t(
              'foundry.checkedEntra',
              'Azure CLI provided a token. No inference was sent; resource permissions were not verified.'
            )
          : t(
              'foundry.checkedKey',
              'Configuration looks valid. No inference was sent; the API key was not verified.'
            )
      )
    } else {
      setStatus(
        action === 'test'
          ? t('foundry.tested', 'Inference completed.')
          : action === 'save'
            ? t('foundry.saved', 'Saved. Open a new Pi chat to select this deployment.')
            : t('foundry.removed', 'Deployment removed. Open a new chat to select another model.')
      )
      focusSaveAfterRemove.current = action === 'remove'
    }
    setBusy(null)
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
          onKeyDown={(event) => {
            if (confirm && event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              cancelRemoveConfirmation()
            }
          }}
          onSubmit={(event) => {
            event.preventDefault()
            void run('save')
          }}
          onChange={(event) => {
            if (event.nativeEvent.isTrusted) {
              clearFeedback()
            }
          }}
        >
          <fieldset className="space-y-3" disabled={!state || !!busy}>
            <legend className="sr-only">
              {t('foundry.connectionDetails', 'Microsoft Foundry connection details')}
            </legend>
            <div className="space-y-1">
              <Label htmlFor="foundry-url">{t('foundry.endpoint', 'Resource URL')}</Label>
              <Input
                id="foundry-url"
                type="url"
                autoComplete="off"
                spellCheck={false}
                value={endpoint}
                required
                onChange={(event) => setEndpoint(event.target.value)}
                placeholder={foundryEndpointPlaceholder(wire, t)}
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
                required
                onChange={(event) => setDeployment(event.target.value)}
                aria-invalid={error === 'deployment'}
                aria-describedby={error === 'deployment' ? 'foundry-error' : undefined}
              />
            </div>
            <FoundryWireSelect
              wire={wire}
              disabled={!state || !!busy}
              onChange={(selected) => {
                setWire(selected)
                clearFeedback()
              }}
            />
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
            {auth === 'entra' && api ? (
              <FoundryEntraFields
                api={api}
                disabled={!state || !!busy}
                error={error}
                identityKind={identityKind}
                identityReference={identityReference}
                scope={scope}
                onChange={clearFeedback}
                onIdentityKindChange={setIdentityKind}
                onIdentityReferenceChange={setIdentityReference}
                onScopeChange={setScope}
              />
            ) : (
              <div className="space-y-1">
                <Label htmlFor="foundry-key">{t('foundry.key', 'API key')}</Label>
                <Input
                  id="foundry-key"
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  required={!state?.connection?.auth}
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
          {api.discovery && (
            <FoundryDeploymentDiscovery
              discovery={api.discovery}
              onImport={(item) => {
                setEndpoint(item.endpoint)
                setDeployment(item.deployment)
                if (item.disableLocalAuth) {
                  setAuth('entra')
                  setKey('')
                }
                clearFeedback()
              }}
            />
          )}
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'foundry.billing',
              'Check settings does not send inference. Test deployment sends one short prompt and may incur charges; it does not include chat or workspace content.'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <FoundryActionButtons
              api={api}
              busy={busy}
              state={state}
              confirm={confirm}
              setConfirm={setConfirm}
              cancelConfirm={cancelRemoveConfirmation}
              probe={probe}
              removeButtonRef={removeButtonRef}
              saveButtonRef={saveButtonRef}
              run={run}
              t={t}
            />
          </div>
          {error ? (
            <p id="foundry-error" role="alert" className="text-settings-detail text-destructive">
              {foundryError(error, t)}
              {diagnostic && <FoundryDiagnosticDetails diagnostic={diagnostic} t={t} />}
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
