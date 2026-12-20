import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { FoundryDiscoveryError } from './foundry-discovery-error'

export const ARM_HOST = 'management.azure.com'
export const ACCOUNT_API_VERSION = '2023-05-01'
export const DEPLOYMENT_API_VERSION = '2025-06-01'
export const ACCOUNT_PAGE_LIMIT = 2
export const ACCOUNT_LIMIT = 50
export const DEPLOYMENT_PAGE_LIMIT = 2
export const DEPLOYMENT_LIMIT = 200

const RESPONSE_LIMIT = 1024 * 1024
const collectionSchema = lazyZodSchema(() =>
  z.object({
    value: z.array(z.unknown()),
    nextLink: z.string().url().optional()
  })
)

export function validateArmNextLink(value: string, expectedPath: string, apiVersion: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new FoundryDiscoveryError('response')
  }
  const params = [...url.searchParams.keys()]
  if (
    url.protocol !== 'https:' ||
    url.hostname !== ARM_HOST ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== expectedPath ||
    params.some((key) => key !== 'api-version' && key !== '$skiptoken') ||
    url.searchParams.get('api-version') !== apiVersion ||
    url.searchParams.getAll('api-version').length !== 1 ||
    url.searchParams.getAll('$skiptoken').length > 1 ||
    (url.searchParams.has('$skiptoken') &&
      (!url.searchParams.get('$skiptoken') || url.searchParams.get('$skiptoken')!.length > 4096))
  ) {
    throw new FoundryDiscoveryError('response')
  }
  return url
}

function armUrl(path: string, apiVersion: string) {
  const url = new URL(path, `https://${ARM_HOST}`)
  url.searchParams.set('api-version', apiVersion)
  return url
}

async function readJson(response: Response) {
  const chunks: Buffer[] = []
  let size = 0
  if (!response.body) {
    throw new FoundryDiscoveryError('response')
  }
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > RESPONSE_LIMIT) {
      throw new FoundryDiscoveryError('response')
    }
    chunks.push(Buffer.from(chunk))
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed
  } catch {
    throw new FoundryDiscoveryError('response')
  }
}

async function getArmCollection(
  url: URL,
  token: string,
  signal: AbortSignal,
  expectedPath: string,
  apiVersion: string
) {
  if (
    url.protocol !== 'https:' ||
    url.hostname !== ARM_HOST ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== expectedPath ||
    url.searchParams.get('api-version') !== apiVersion ||
    url.searchParams.getAll('api-version').length !== 1 ||
    [...url.searchParams.keys()].some((key) => key !== 'api-version' && key !== '$skiptoken')
  ) {
    throw new FoundryDiscoveryError('response')
  }
  let response: Response
  try {
    response = await mainSessionFetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: { authorization: `Bearer ${token}` }
    })
  } catch {
    signal.throwIfAborted()
    throw new FoundryDiscoveryError('arm')
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new FoundryDiscoveryError(
      response.status === 401 || response.status === 403 ? 'arm' : 'response'
    )
  }
  const parsed = collectionSchema.safeParse(await readJson(response))
  if (!parsed.success) {
    throw new FoundryDiscoveryError('response')
  }
  return parsed.data
}

export async function readArmPages<T>(
  path: string,
  apiVersion: string,
  pageLimit: number,
  itemLimit: number,
  token: string,
  signal: AbortSignal,
  parseItem: (value: unknown) => T | null
) {
  const items: T[] = []
  const expectedPath = new URL(path, `https://${ARM_HOST}`).pathname
  let url: URL | undefined = armUrl(path, apiVersion)
  let truncated = false
  for (let page = 0; url && page < pageLimit; page++) {
    const response = await getArmCollection(url, token, signal, expectedPath, apiVersion)
    for (const raw of response.value) {
      if (items.length >= itemLimit) {
        truncated = true
        break
      }
      const item = parseItem(raw)
      if (item !== null) {
        items.push(item)
      }
    }
    if (truncated || !response.nextLink) {
      url = undefined
      break
    }
    url = validateArmNextLink(response.nextLink, expectedPath, apiVersion)
    if (page === pageLimit - 1) {
      truncated = true
      url = undefined
    }
  }
  return { items, truncated }
}
