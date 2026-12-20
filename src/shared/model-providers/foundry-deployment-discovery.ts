export type FoundrySubscription = {
  id: string
  name: string
  isDefault: boolean
}

export type FoundrySubscriptionsResult =
  | {
      subscriptions: FoundrySubscription[]
      selectedId: string | null
      truncated: boolean
    }
  | { error: FoundryDiscoveryFailure }

export type FoundryDiscoveredDeployment = {
  id: string
  accountName: string
  endpoint: string
  deployment: string
  modelName?: string
  modelVersion?: string
  modelFormat?: string
  status?: string
  disableLocalAuth: boolean
  importable: boolean
}

export type FoundryDeploymentsResult =
  | { deployments: FoundryDiscoveredDeployment[]; truncated: boolean }
  | { error: FoundryDiscoveryFailure }

export type FoundryDiscoveryFailure =
  | 'forbidden'
  | 'entra-cli'
  | 'entra-login'
  | 'entra-token'
  | 'subscription'
  | 'arm'
  | 'response'
  | 'cancelled'

export type FoundryDeploymentDiscoveryApi = {
  listSubscriptions(refresh?: boolean): Promise<FoundrySubscriptionsResult>
  discoverDeployments(subscriptionId: string): Promise<FoundryDeploymentsResult>
  cancel(): Promise<void>
}
