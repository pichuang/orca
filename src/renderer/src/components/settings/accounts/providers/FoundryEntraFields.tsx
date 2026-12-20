import { useEffect, useState } from 'react'
import type {
  FoundryApi,
  FoundryFailure,
  FoundryIdentityOptionsResult,
  FoundryIdentityOptions,
  FoundryIdentitySelection,
  FoundryTokenScope
} from '../../../../../../shared/model-providers/foundry-connection'
import { FOUNDRY_TOKEN_SCOPES } from '../../../../../../shared/model-providers/foundry-connection'
import { useTranslate } from '@/i18n/use-translate'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { foundryError } from './foundry-error'

async function refreshFoundryProfile(
  api: FoundryApi
): Promise<FoundryIdentityOptionsResult | undefined> {
  try {
    return await api.listIdentities(true)
  } catch {
    return undefined
  }
}

type Props = {
  api: FoundryApi
  disabled: boolean
  error?: FoundryFailure
  identityKind: FoundryIdentitySelection['kind']
  identityReference: string
  scope: FoundryTokenScope
  onChange(): void
  onIdentityKindChange(kind: FoundryIdentitySelection['kind']): void
  onIdentityReferenceChange(reference: string): void
  onScopeChange(scope: FoundryTokenScope): void
}

export function FoundryEntraFields({
  api,
  disabled,
  error,
  identityKind,
  identityReference,
  scope,
  onChange,
  onIdentityKindChange,
  onIdentityReferenceChange,
  onScopeChange
}: Props) {
  const t = useTranslate()
  const [identityOptions, setIdentityOptions] = useState<FoundryIdentityOptions>()
  const [profileError, setProfileError] = useState<FoundryFailure>()
  const [profileRefreshing, setProfileRefreshing] = useState(false)
  const [profileRefreshed, setProfileRefreshed] = useState(false)

  useEffect(() => {
    if (identityKind === 'default') {
      setIdentityOptions(undefined)
      setProfileError(undefined)
      return
    }
    let active = true
    setProfileError(undefined)
    void api
      .listIdentities()
      .then((result) => {
        if (!active) {
          return
        }
        if ('error' in result) {
          setIdentityOptions(undefined)
          setProfileError(result.error)
          return
        }
        setIdentityOptions(result.identities)
      })
      .catch(() => {
        if (active) {
          setIdentityOptions(undefined)
          setProfileError('entra-token')
        }
      })
    return () => {
      active = false
    }
  }, [api, identityKind])

  async function refreshProfile() {
    setProfileRefreshing(true)
    setProfileError(undefined)
    setProfileRefreshed(false)
    const result = await refreshFoundryProfile(api)
    if (!result) {
      setProfileError('entra-token')
    } else if ('error' in result) {
      setProfileError(result.error)
    } else {
      setIdentityOptions(result.identities)
      setProfileRefreshed(true)
    }
    setProfileRefreshing(false)
  }

  const choices =
    identityKind === 'subscription' ? identityOptions?.subscriptions : identityOptions?.tenants

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="foundry-identity">{t('foundry.identity', 'Azure CLI identity')}</Label>
        <Select
          value={identityKind}
          onValueChange={(value) => {
            if (value === 'default' || value === 'subscription' || value === 'tenant') {
              onIdentityKindChange(value)
              onIdentityReferenceChange('')
              onChange()
            }
          }}
          disabled={disabled}
        >
          <SelectTrigger id="foundry-identity" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">
              {t('foundry.identityDefault', 'Use the Azure CLI default')}
            </SelectItem>
            <SelectItem value="subscription">
              {t('foundry.identitySubscription', 'Choose a subscription')}
            </SelectItem>
            <SelectItem value="tenant">
              {t('foundry.identityTenant', 'Tenant only (advanced)')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      {identityKind !== 'default' && (
        <div className="space-y-1">
          <Label htmlFor="foundry-identity-choice">
            {identityKind === 'subscription'
              ? t('foundry.identitySubscription', 'Choose a subscription')
              : t('foundry.identityTenant', 'Tenant only (advanced)')}
          </Label>
          <Select
            value={identityReference}
            onValueChange={(value) => {
              onIdentityReferenceChange(value)
              onChange()
            }}
            disabled={disabled || !choices?.length}
          >
            <SelectTrigger
              id="foundry-identity-choice"
              size="sm"
              className="w-full"
              aria-invalid={error === 'entra-identity'}
              aria-describedby={error === 'entra-identity' ? 'foundry-error' : undefined}
            >
              <SelectValue placeholder={t('foundry.identityChoose', 'Select a profile entry')} />
            </SelectTrigger>
            <SelectContent>
              {identityReference &&
                !choices?.some((choice) => choice.reference === identityReference) && (
                  <SelectItem value={identityReference}>
                    {t('foundry.identityUnavailable', 'Saved selection unavailable')}
                  </SelectItem>
                )}
              {choices?.map((choice) => (
                <SelectItem key={choice.reference} value={choice.reference}>
                  {choice.tenantNumber
                    ? t('foundry.tenantLabel', 'Tenant {{number}}', {
                        number: choice.tenantNumber
                      })
                    : null}
                  {choice.label ? `${choice.tenantNumber ? ' · ' : ''}${choice.label}` : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {profileError && (
        <p role="alert" className="text-settings-detail text-destructive">
          {foundryError(profileError, t)}
        </p>
      )}
      <p className="text-settings-detail text-muted-foreground">
        {t(
          'foundry.identityHelp',
          'Subscription selection uses its profile account. Tenant-only uses the Azure CLI default account.'
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || profileRefreshing}
          onClick={() => void refreshProfile()}
        >
          {profileRefreshing
            ? t('foundry.identityRefreshing', 'Refreshing Azure CLI profile…')
            : t('foundry.identityRefresh', 'Refresh Azure CLI profile')}
        </Button>
        {profileRefreshed && (
          <span role="status" className="text-settings-detail text-muted-foreground">
            {t('foundry.identityRefreshed', 'Azure CLI profile refreshed.')}
          </span>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="foundry-scope">{t('foundry.scope', 'Token scope')}</Label>
        <Select
          value={scope}
          onValueChange={(value) => {
            const selected = FOUNDRY_TOKEN_SCOPES.find((option) => option === value)
            if (selected) {
              onScopeChange(selected)
              onChange()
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
            <SelectItem value="https://cognitiveservices.azure.com/.default">
              {t('foundry.scopeCognitive', 'Azure Cognitive Services (default)')}
            </SelectItem>
            <SelectItem value="https://ai.azure.com/.default">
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
    </div>
  )
}
