import { useEffect, useState } from 'react'
import type {
  FoundryDiscoveredDeployment,
  FoundryDeploymentDiscoveryApi,
  FoundryDiscoveryFailure,
  FoundrySubscription
} from '../../../../../../shared/model-providers/foundry-deployment-discovery'
import { useTranslate } from '@/i18n/use-translate'
import { FoundryDeploymentDiscoveryError } from './FoundryDeploymentDiscoveryError'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

async function searchDeployments(discovery: FoundryDeploymentDiscoveryApi, subscriptionId: string) {
  try {
    return await discovery.discoverDeployments(subscriptionId)
  } catch {
    return { error: 'response' as const }
  }
}

export function FoundryDeploymentDiscovery({
  discovery,
  onImport
}: {
  discovery: FoundryDeploymentDiscoveryApi
  onImport: (deployment: FoundryDiscoveredDeployment) => void
}) {
  const t = useTranslate()
  const [subscriptions, setSubscriptions] = useState<FoundrySubscription[]>([])
  const [subscriptionId, setSubscriptionId] = useState('')
  const [subscriptionsTruncated, setSubscriptionsTruncated] = useState(false)
  const [subscriptionsLoading, setSubscriptionsLoading] = useState(false)
  const [subscriptionsLoaded, setSubscriptionsLoaded] = useState(false)
  const [discovered, setDiscovered] = useState<FoundryDiscoveredDeployment[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FoundryDiscoveryFailure>()
  const [status, setStatus] = useState('')
  const [truncated, setTruncated] = useState(false)
  const [page, setPage] = useState(0)
  const pageSize = 10
  const pageCount = Math.max(1, Math.ceil(discovered.length / pageSize))

  function loadSubscriptions(refresh = false) {
    if ((!refresh && subscriptionsLoaded) || subscriptionsLoading) {
      return
    }
    setSubscriptionsLoading(true)
    setError(undefined)
    void discovery
      .listSubscriptions(refresh)
      .then((result) => {
        if ('error' in result) {
          setError(result.error)
        } else {
          setSubscriptions(result.subscriptions)
          setSubscriptionId(result.selectedId ?? '')
          setSubscriptionsTruncated(result.truncated)
          setSubscriptionsLoaded(true)
        }
      })
      .catch(() => {
        setError('response')
      })
      .finally(() => {
        setSubscriptionsLoading(false)
      })
  }

  useEffect(() => {
    return () => {
      void discovery.cancel()
    }
  }, [discovery])

  async function search() {
    if (!subscriptionId || busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    setStatus('')
    setDiscovered([])
    setTruncated(false)
    setPage(0)
    const result = await searchDeployments(discovery, subscriptionId)
    setBusy(false)
    if ('error' in result) {
      setError(result.error)
      return
    }
    setDiscovered(result.deployments)
    setTruncated(result.truncated)
    setStatus(
      result.deployments.length
        ? t('foundry.discovery.results', '{{count}} deployments found.', {
            count: result.deployments.length
          })
        : t(
            'foundry.discovery.empty',
            'No supported-endpoint deployments were found in this subscription.'
          )
    )
  }

  return (
    <section className="space-y-3 rounded-md border border-border p-3">
      <div className="space-y-1">
        <h3 className="text-settings-heading font-medium">
          {t('foundry.discovery.title', 'Explore ARM deployments')}
        </h3>
        <p className="text-settings-detail text-muted-foreground">
          {t(
            'foundry.discovery.help',
            'Load subscriptions, choose one, then search it explicitly. Reads deployment metadata with Azure CLI; the inference API key is never sent to Azure Resource Manager.'
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-52 flex-1 space-y-1">
          <Label htmlFor="foundry-subscription">
            {t('foundry.discovery.subscription', 'Azure subscription')}
          </Label>
          <Select
            value={subscriptionId}
            onValueChange={(value) => {
              if (!value) {
                return
              }
              setSubscriptionId(value)
              setDiscovered([])
              setTruncated(false)
              setPage(0)
              setStatus('')
              setError(undefined)
            }}
            onOpenChange={(open) => {
              if (open) {
                void loadSubscriptions()
              }
            }}
            disabled={busy || subscriptionsLoading || !subscriptionsLoaded || !subscriptions.length}
          >
            <SelectTrigger id="foundry-subscription" size="sm" className="w-full">
              <SelectValue
                placeholder={
                  subscriptionsLoading
                    ? t('foundry.discovery.loadingSubscriptions', 'Loading subscriptions…')
                    : subscriptionsLoaded
                      ? t('foundry.discovery.noSubscription', 'No enabled subscription found')
                      : t('foundry.discovery.loadFirst', 'Load subscriptions to begin')
                }
              />
            </SelectTrigger>
            <SelectContent>
              {subscriptions.map((subscription) => (
                <SelectItem key={subscription.id} value={subscription.id}>
                  {subscription.name}
                  {subscription.isDefault ? ` · ${t('foundry.discovery.current', 'Current')}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy || subscriptionsLoading}
          onClick={() => loadSubscriptions(subscriptionsLoaded)}
        >
          {subscriptionsLoading
            ? t('foundry.discovery.loadingSubscriptions', 'Loading subscriptions…')
            : subscriptionsLoaded
              ? t('foundry.discovery.refreshSubscriptions', 'Refresh subscriptions')
              : t('foundry.discovery.loadSubscriptions', 'Load subscriptions')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!subscriptionId || busy || subscriptionsLoading || !subscriptionsLoaded}
          onClick={() => void search()}
        >
          {busy
            ? t('foundry.discovery.searching', 'Searching ARM…')
            : t('foundry.discovery.search', 'Search selected subscription')}
        </Button>
        {busy && (
          <Button type="button" size="sm" variant="ghost" onClick={() => void discovery.cancel()}>
            {t('foundry.cancel', 'Cancel')}
          </Button>
        )}
      </div>
      {subscriptionsTruncated && (
        <p className="text-settings-detail text-muted-foreground">
          {t(
            'foundry.discovery.subscriptionsLimited',
            'Only the first 256 enabled subscriptions are shown.'
          )}
        </p>
      )}
      {error && <FoundryDeploymentDiscoveryError error={error} />}
      {status && (
        <p role="status" className="text-settings-detail text-muted-foreground">
          {status}
        </p>
      )}
      {truncated && (
        <p className="text-settings-detail text-muted-foreground">
          {t(
            'foundry.discovery.resultsLimited',
            'The search reached its safety limit of 50 accounts or 200 deployments. Some results may be omitted; enter a known resource URL and deployment manually to narrow the search.'
          )}
        </p>
      )}
      {discovered.length > 0 && (
        <>
          <ul className="space-y-2">
            {discovered.slice(page * pageSize, (page + 1) * pageSize).map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"
              >
                <div className="min-w-0 space-y-1">
                  <p className="break-all font-medium">{item.deployment}</p>
                  <p className="text-settings-detail text-muted-foreground">
                    {item.accountName}
                    {item.modelName ? ` · ${item.modelName}` : ''}
                    {item.modelVersion ? ` · ${item.modelVersion}` : ''}
                    {item.status ? ` · ${item.status}` : ''}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!item.importable || busy}
                  onClick={() => {
                    onImport(item)
                    setStatus(
                      t(
                        'foundry.discovery.imported',
                        'Draft updated. Review it and select Save to confirm the connection.'
                      )
                    )
                  }}
                >
                  {item.importable
                    ? t('foundry.discovery.import', 'Use deployment')
                    : t('foundry.discovery.unsupported', 'Unsupported format')}
                </Button>
              </li>
            ))}
          </ul>
          {pageCount > 1 && (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={page === 0}
                onClick={() => setPage((value) => value - 1)}
              >
                {t('foundry.discovery.previous', 'Previous')}
              </Button>
              <span className="text-settings-detail text-muted-foreground">
                {t('foundry.discovery.page', 'Page {{current}} of {{total}}', {
                  current: page + 1,
                  total: pageCount
                })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={page + 1 >= pageCount}
                onClick={() => setPage((value) => value + 1)}
              >
                {t('foundry.discovery.next', 'Next')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
