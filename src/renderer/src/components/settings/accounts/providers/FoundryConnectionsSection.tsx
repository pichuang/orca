import { foundryError } from './foundry-error'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { SettingsSearchScope } from '../../section-layout/settings-section-search-context'
import { matchesSettingsSearch } from '../../search/settings-search'
import type { AccountsPaneSectionModel } from '../accounts-pane-types'
import { useEffect, useRef, useState } from 'react'
import type {
  FoundryApi,
  FoundryFailure,
  FoundryResult,
  FoundryState
} from '../../../../../../shared/model-providers/foundry-connection'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AccountProvider } from '../account-provider'
import { ACCOUNTS_SECTION_IDS, getAccountsFoundrySearchEntries } from '../accounts-search'

export function FoundryConnectionsSection({ api }: { api?: FoundryApi }) {
  const t = useTranslate()
  const [state, setState] = useState<FoundryState>()
  const [endpoint, setEndpoint] = useState('')
  const [deployment, setDeployment] = useState('')
  const [apiKey, setKey] = useState('')
  const [busy, setBusy] = useState<'test' | 'save' | 'remove' | null>(null)
  const [error, setError] = useState<FoundryFailure>()
  const [status, setStatus] = useState('')
  const [confirm, setConfirm] = useState(false)
  const probe = useRef<string | null>(null)

  function populate(next: FoundryState) {
    setState(next)
    setEndpoint(next.connection?.endpoint ?? '')
    setDeployment(next.connection?.deployment ?? '')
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

  async function run(action: 'test' | 'save' | 'remove') {
    if (!state || !api || busy) {
      return
    }
    clearFeedback()
    setBusy(action)
    const draft = {
      endpoint: endpoint.trim(),
      deployment: deployment.trim(),
      apiKey: apiKey.trim(),
      revision: state.revision
    }
    try {
      let result: FoundryResult
      if (action === 'test') {
        const id = createNonSecureContextUuid()
        probe.current = id
        result = await api.test(draft, id)
        if (probe.current !== id) {
          return
        }
        probe.current = null
      } else {
        result = action === 'save' ? await api.save(draft) : await api.remove(state.revision ?? '')
      }
      if ('error' in result) {
        setError(result.error)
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
            : t('foundry.removed', 'Deployment removed.')
      )
    } catch {
      setError('storage')
    } finally {
      setBusy(null)
    }
  }

  return (
    <AccountProvider
      id={ACCOUNTS_SECTION_IDS.foundry}
      name="Microsoft Foundry"
      title="Microsoft Foundry"
      current={state?.connection?.deployment}
      configured={!!state?.connection}
      description={
        api
          ? t(
              'foundry.description',
              'Use one GPT Responses deployment in a new local Pi chat. Requires Pi 1.10 or later.'
            )
          : t('foundry.desktop', 'Available only on the local desktop outside WSL.')
      }
    >
      {api && (
        <form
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
                placeholder="https://example.services.ai.azure.com"
                aria-invalid={error === 'invalid'}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="foundry-model">{t('foundry.deployment', 'Deployment name')}</Label>
              <Input
                id="foundry-model"
                spellCheck={false}
                value={deployment}
                onChange={(event) => setDeployment(event.target.value)}
                aria-invalid={error === 'invalid'}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="foundry-key">{t('foundry.key', 'API key')}</Label>
              <Input
                id="foundry-key"
                type="password"
                autoComplete="new-password"
                value={apiKey}
                onChange={(event) => setKey(event.target.value)}
                placeholder={
                  state?.connection
                    ? t('foundry.stored', 'Key saved · enter a new key to replace it')
                    : undefined
                }
                aria-invalid={error === 'unauthorized'}
              />
            </div>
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
                  variant="destructive"
                  size="sm"
                  onClick={(event) => {
                    event.preventDefault()
                    void run('remove')
                  }}
                >
                  {t('foundry.confirm', 'Remove deployment and key')}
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
            <p role="alert" className="text-settings-detail text-destructive">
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
  model: AccountsPaneSectionModel,
  wslHostDistro: string | null
) {
  const entries = getAccountsFoundrySearchEntries()
  if (!matchesSettingsSearch(model.searchQuery, entries)) {
    return null
  }
  const local =
    !model.isRemoteAccountScope &&
    !isWebClientLocation() &&
    !wslHostDistro &&
    model.accountRuntime.runtime === 'host'
  return (
    <SettingsSearchScope key={local ? 'foundry' : 'foundry-disabled'} entries={entries}>
      <FoundryConnectionsSection api={local ? window.api.foundry : undefined} />
    </SettingsSearchScope>
  )
}
