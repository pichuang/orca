import { Cloud } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  DEFAULT_FOUNDRY_WIRE,
  FOUNDRY_TOKEN_SCOPES,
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
import { FoundryDeploymentDiscovery } from './FoundryDeploymentDiscovery'
import { FoundryConnectionFields } from './FoundryConnectionFields'
import { FoundryConnectionActions, type FoundryAction } from './FoundryConnectionActions'
import { useTranslate } from '@/i18n/use-translate'
import { AccountProvider } from '../account-provider'
import { ACCOUNTS_SECTION_IDS, getAccountsFoundrySearchEntries } from '../accounts-search'

async function submit(api: FoundryApi, action: FoundryAction, draft: FoundryDraft, id: string) {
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
  const [busy, setBusy] = useState<FoundryAction | null>(null)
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
      if (api.discovery) {
        void api.discovery.cancel()
      }
      probe.current = null
    }
  }, [api])

  function clearFeedback() {
    setStatus('')
    setError(undefined)
    setConfirm(false)
  }

  async function run(action: FoundryAction) {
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
          <FoundryConnectionFields
            endpoint={endpoint}
            setEndpoint={setEndpoint}
            deployment={deployment}
            setDeployment={setDeployment}
            wire={wire}
            setWire={setWire}
            auth={auth}
            setAuth={setAuth}
            apiKey={apiKey}
            setKey={setKey}
            scope={scope}
            setScope={setScope}
            connection={state?.connection ?? null}
            disabled={!state || !!busy}
            error={error}
            clearFeedback={clearFeedback}
          />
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
              'Testing sends one short prompt and may incur charges. It does not include chat or workspace content.'
            )}
          </p>
          <FoundryConnectionActions
            busy={busy}
            confirm={confirm}
            connected={!!state?.connection}
            enabled={!!state}
            onCancelTest={() => {
              if (probe.current) {
                void api.cancel(probe.current)
              }
            }}
            onConfirmChange={setConfirm}
            onRun={(action) => void run(action)}
          />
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
