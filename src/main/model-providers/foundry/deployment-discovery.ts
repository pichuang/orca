import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { FoundryDiscoveredDeployment } from '../../../shared/model-providers/foundry-deployment-discovery'
import {
  ACCOUNT_API_VERSION,
  ACCOUNT_LIMIT,
  ACCOUNT_PAGE_LIMIT,
  DEPLOYMENT_API_VERSION,
  DEPLOYMENT_LIMIT,
  DEPLOYMENT_PAGE_LIMIT,
  readArmPages
} from './foundry-arm-rest'
import {
  getFoundryArmToken,
  listFoundrySubscriptions as readFoundrySubscriptions
} from './foundry-discovery-azure-cli'
import { FoundryDiscoveryError } from './foundry-discovery-error'
import {
  invalidateFoundryIdentityCache,
  resolveFoundrySubscriptionIdentity
} from './azure-cli-profile'
import { FoundryError } from './foundry-error'

export { FoundryDiscoveryError }

export async function listFoundrySubscriptions(signal: AbortSignal, refresh = false) {
  if (refresh) {
    invalidateFoundryIdentityCache()
  }
  return readFoundrySubscriptions(signal)
}

const accountSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(2048),
    name: z.string().min(1).max(256),
    properties: z.object({
      endpoint: z.string().url(),
      endpoints: z.record(z.string(), z.string()).optional(),
      disableLocalAuth: z.boolean().optional()
    })
  })
)
const deploymentSchema = lazyZodSchema(() =>
  z.object({
    name: z.string().min(1).max(256),
    properties: z
      .object({
        model: z
          .object({
            name: z.string().max(256).optional(),
            version: z.string().max(128).optional(),
            format: z.string().max(128).optional()
          })
          .optional(),
        provisioningState: z.string().max(128).optional()
      })
      .optional()
  })
)

function accountResourcePath(resourceId: string, subscriptionId: string) {
  const segments = resourceId.split('/').filter(Boolean)
  if (
    segments.length !== 8 ||
    segments[0].toLowerCase() !== 'subscriptions' ||
    segments[1].toLowerCase() !== subscriptionId.toLowerCase() ||
    segments[2].toLowerCase() !== 'resourcegroups' ||
    segments[4].toLowerCase() !== 'providers' ||
    segments[5].toLowerCase() !== 'microsoft.cognitiveservices' ||
    segments[6].toLowerCase() !== 'accounts' ||
    segments.some(
      (segment) => !segment || segment.includes('%') || segment === '.' || segment === '..'
    )
  ) {
    throw new FoundryDiscoveryError('response')
  }
  return `/${segments.map(encodeURIComponent).join('/')}`
}

function supportedEndpoint(value: string): string | null {
  try {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    ) {
      throw new FoundryDiscoveryError('response')
    }
    if (
      !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:services\.ai|openai)\.azure\.com\/?$/i.test(
        url.origin + url.pathname
      )
    ) {
      return null
    }
    return url.origin
  } catch {
    throw new FoundryDiscoveryError('response')
  }
}

export function parseFoundryAccount(value: unknown, subscriptionId: string) {
  const result = accountSchema.safeParse(value)
  if (!result.success) {
    throw new FoundryDiscoveryError('response')
  }
  const endpoint =
    supportedEndpoint(result.data.properties.endpoint) ??
    (result.data.properties.endpoints?.['AI Foundry API']
      ? supportedEndpoint(result.data.properties.endpoints['AI Foundry API'])
      : null)
  if (!endpoint) {
    return null
  }
  return {
    id: accountResourcePath(result.data.id, subscriptionId),
    name: result.data.name,
    endpoint,
    disableLocalAuth: result.data.properties.disableLocalAuth ?? false
  }
}

function parseDeployment(
  value: unknown,
  account: NonNullable<ReturnType<typeof parseFoundryAccount>>
): FoundryDiscoveredDeployment {
  const result = deploymentSchema.safeParse(value)
  if (!result.success) {
    throw new FoundryDiscoveryError('response')
  }
  const deployment = result.data
  return {
    id: `${account.name}/${deployment.name}`,
    accountName: account.name,
    endpoint: account.endpoint,
    deployment: deployment.name,
    ...(deployment.properties?.model?.name ? { modelName: deployment.properties.model.name } : {}),
    ...(deployment.properties?.model?.version
      ? { modelVersion: deployment.properties.model.version }
      : {}),
    ...(deployment.properties?.model?.format
      ? { modelFormat: deployment.properties.model.format }
      : {}),
    ...(deployment.properties?.provisioningState
      ? { status: deployment.properties.provisioningState }
      : {}),
    disableLocalAuth: account.disableLocalAuth,
    importable: deployment.properties?.model?.format?.toLowerCase() === 'openai'
  }
}

export async function discoverFoundryDeployments(rawSubscriptionId: string, signal: AbortSignal) {
  const subscriptionId = z.uuid().safeParse(rawSubscriptionId)
  if (!subscriptionId.success) {
    throw new FoundryDiscoveryError('subscription')
  }
  const available = await listFoundrySubscriptions(signal)
  if (
    !available.subscriptions.some(
      (item) => item.id.toLowerCase() === subscriptionId.data.toLowerCase()
    )
  ) {
    throw new FoundryDiscoveryError('subscription')
  }
  let identity
  try {
    identity = await resolveFoundrySubscriptionIdentity(subscriptionId.data, signal)
  } catch (error) {
    if (
      error instanceof FoundryError &&
      (error.code === 'entra-cli' || error.code === 'entra-login')
    ) {
      throw new FoundryDiscoveryError(error.code)
    }
    if (error instanceof FoundryError && error.code === 'entra-identity') {
      throw new FoundryDiscoveryError('subscription')
    }
    throw new FoundryDiscoveryError('entra-token')
  }
  const { token } = await getFoundryArmToken(identity, signal)
  const accountPath = `/subscriptions/${encodeURIComponent(subscriptionId.data)}/providers/Microsoft.CognitiveServices/accounts`
  const accounts = await readArmPages(
    accountPath,
    ACCOUNT_API_VERSION,
    ACCOUNT_PAGE_LIMIT,
    ACCOUNT_LIMIT,
    token,
    signal,
    (value) => parseFoundryAccount(value, subscriptionId.data)
  )
  const deployments: FoundryDiscoveredDeployment[] = []
  let truncated = accounts.truncated
  for (const account of accounts.items) {
    if (deployments.length >= DEPLOYMENT_LIMIT) {
      truncated = true
      break
    }
    const found = await readArmPages(
      `${account.id}/deployments`,
      DEPLOYMENT_API_VERSION,
      DEPLOYMENT_PAGE_LIMIT,
      DEPLOYMENT_LIMIT - deployments.length,
      token,
      signal,
      (value) => parseDeployment(value, account)
    )
    deployments.push(...found.items)
    truncated ||= found.truncated
  }
  return { deployments, truncated }
}
