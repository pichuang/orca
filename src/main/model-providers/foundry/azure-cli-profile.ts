import { createHash } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type {
  FoundryIdentityOptions,
  FoundryIdentitySelection
} from '../../../shared/model-providers/foundry-connection'
import { FoundryError } from './foundry-error'
import { runAzureCli } from './entra-credential'

export type CliAccount = {
  subscriptionId: string
  subscriptionName: string
  tenantId: string
  userFingerprint: string
  isDefault: boolean
}

export type FoundryTokenIdentity = {
  kind: 'default' | 'subscription' | 'tenant'
  tenantId: string
  subscriptionId: string
  userFingerprint: string
}

export type FoundryTokenIdentityResolver = (
  selection: FoundryIdentitySelection | undefined,
  signal: AbortSignal
) => Promise<FoundryTokenIdentity>
type AzureCliRunner = (args: string[], signal: AbortSignal) => Promise<string>

const accountId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const accountSchema = lazyZodSchema(() =>
  z.array(
    z.object({
      id: z.string(),
      name: z.string().nullish(),
      tenantId: z.string(),
      userName: z.string().nullish(),
      state: z.string(),
      isDefault: z.boolean().optional()
    })
  )
)
function fingerprint(value: string) {
  return createHash('sha256').update(value.trim().toLowerCase()).digest('hex')
}

function reference(kind: 'subscription' | 'tenant', ...values: string[]) {
  return `${kind === 'subscription' ? 'sub' : 'tenant'}_${fingerprint(values.join('\0'))}`
}

function safeSubscriptionName(value?: string | null) {
  const cleaned = Array.from(value ?? '')
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint >= 0x20 && (codePoint < 0x7f || codePoint > 0x9f)
    })
    .join('')
    .trim()
    .slice(0, 120)
  return cleaned || 'Subscription'
}

let accountCache: { accounts: CliAccount[]; validUntil: number } | undefined
let defaultAccountCache: { account: CliAccount; validUntil: number } | undefined

export function invalidateFoundryIdentityCache() {
  accountCache = undefined
  defaultAccountCache = undefined
}

export function parseAzureCliAccounts(stdout: string): CliAccount[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new FoundryError('entra-token')
  }
  const result = accountSchema.safeParse(parsed)
  if (!result.success) {
    throw new FoundryError('entra-token')
  }
  return result.data.flatMap((account) => {
    if (
      account.state.toLowerCase() !== 'enabled' ||
      !accountId.test(account.id) ||
      !accountId.test(account.tenantId) ||
      !account.userName?.trim()
    ) {
      return []
    }
    return [
      {
        subscriptionId: account.id,
        subscriptionName: safeSubscriptionName(account.name),
        tenantId: account.tenantId,
        userFingerprint: fingerprint(account.userName),
        isDefault: account.isDefault === true
      }
    ]
  })
}

async function readAccounts(
  signal: AbortSignal,
  runner: AzureCliRunner = runAzureCli
): Promise<CliAccount[]> {
  const cached = accountCache
  if (cached && cached.validUntil > Date.now()) {
    return cached.accounts
  }
  const stdout = await runner(
    [
      'account',
      'list',
      '--all',
      '--output',
      'json',
      '--query',
      '[].{id:id,name:name,tenantId:tenantId,userName:user.name,state:state,isDefault:isDefault}',
      '--only-show-errors'
    ],
    signal
  )
  const accounts = parseAzureCliAccounts(stdout)
  accountCache = { accounts, validUntil: Date.now() + 300000 }
  return accounts
}

function readTenantIds(accounts: readonly CliAccount[]) {
  return [...new Set(accounts.map((account) => account.tenantId.toLowerCase()))]
}

export function buildFoundryIdentityOptions(
  accounts: readonly CliAccount[],
  tenants = accounts.map((account) => account.tenantId.toLowerCase())
): FoundryIdentityOptions {
  const subscriptions = new Map<
    string,
    { reference: string; label: string; tenantNumber?: number }
  >()
  const accountFingerprints = new Map<string, Set<string>>()
  const tenantIds = [...new Set(tenants.map((tenant) => tenant.toLowerCase()))].sort(
    (left, right) => reference('tenant', left).localeCompare(reference('tenant', right))
  )
  const tenantNumbers = new Map(tenantIds.map((id, index) => [id, index + 1]))
  for (const account of accounts) {
    const tenantId = account.tenantId.toLowerCase()
    const ref = reference('subscription', tenantId, account.subscriptionId.toLowerCase())
    subscriptions.set(ref, {
      reference: ref,
      label: account.subscriptionName.slice(0, 120),
      tenantNumber: tenantNumbers.get(tenantId)
    })
    const fingerprints = accountFingerprints.get(ref) ?? new Set<string>()
    fingerprints.add(account.userFingerprint)
    accountFingerprints.set(ref, fingerprints)
  }
  return {
    subscriptions: [...subscriptions.values()]
      .filter((choice) => accountFingerprints.get(choice.reference)?.size === 1)
      .sort((left, right) => left.label.localeCompare(right.label)),
    tenants: tenantIds.map((tenantId, index) => ({
      reference: reference('tenant', tenantId),
      label: '',
      tenantNumber: index + 1
    }))
  }
}

export async function listFoundryIdentityOptions(
  signal = new AbortController().signal,
  refresh = false
): Promise<FoundryIdentityOptions> {
  if (refresh) {
    invalidateFoundryIdentityCache()
  }
  const accounts = await readAccounts(signal)
  return buildFoundryIdentityOptions(accounts, readTenantIds(accounts))
}

async function readDefaultAccount(
  signal: AbortSignal,
  runner: AzureCliRunner = runAzureCli
): Promise<CliAccount> {
  if (defaultAccountCache && defaultAccountCache.validUntil > Date.now()) {
    return defaultAccountCache.account
  }
  const stdout = await runner(
    [
      'account',
      'show',
      '--output',
      'json',
      '--query',
      '{id:id,name:name,tenantId:tenantId,userName:user.name,state:state,isDefault:isDefault}',
      '--only-show-errors'
    ],
    signal
  )
  const accounts = parseAzureCliAccounts(
    JSON.stringify([
      {
        ...JSON.parse(stdout),
        isDefault: true
      }
    ])
  )
  const selected = accounts[0]
  if (!selected) {
    throw new FoundryError('entra-login')
  }
  defaultAccountCache = { account: selected, validUntil: Date.now() + 300000 }
  return selected
}

export async function resolveFoundryTokenIdentity(
  selection: FoundryIdentitySelection | undefined,
  signal: AbortSignal,
  runner: AzureCliRunner = runAzureCli
): Promise<FoundryTokenIdentity> {
  if (!selection || selection.kind === 'default') {
    const selected = await readDefaultAccount(signal, runner)
    return {
      kind: 'default',
      tenantId: selected.tenantId.toLowerCase(),
      subscriptionId: selected.subscriptionId.toLowerCase(),
      userFingerprint: selected.userFingerprint
    }
  }

  const accounts = await readAccounts(signal, runner)
  if (selection.kind === 'subscription') {
    const selected = accounts.find(
      (account) =>
        reference(
          'subscription',
          account.tenantId.toLowerCase(),
          account.subscriptionId.toLowerCase()
        ) === selection.reference
    )
    if (
      !selected ||
      new Set(
        accounts
          .filter(
            (account) =>
              reference(
                'subscription',
                account.tenantId.toLowerCase(),
                account.subscriptionId.toLowerCase()
              ) === selection.reference
          )
          .map((account) => account.userFingerprint)
      ).size !== 1
    ) {
      throw new FoundryError('entra-identity')
    }
    return {
      kind: 'subscription',
      tenantId: selected.tenantId.toLowerCase(),
      subscriptionId: selected.subscriptionId.toLowerCase(),
      userFingerprint: selected.userFingerprint
    }
  }

  const tenantId = readTenantIds(accounts).find(
    (id) => reference('tenant', id) === selection.reference
  )
  const selected = accounts.find((account) => account.isDefault)
  if (!tenantId) {
    throw new FoundryError('entra-identity')
  }
  return {
    kind: 'tenant',
    tenantId,
    subscriptionId: selected?.subscriptionId.toLowerCase() ?? '',
    userFingerprint: selected?.userFingerprint ?? 'default-profile'
  }
}

export async function resolveFoundrySubscriptionIdentity(
  subscriptionId: string,
  signal: AbortSignal,
  runner: AzureCliRunner = runAzureCli
): Promise<FoundryTokenIdentity> {
  const accounts = await readAccounts(signal, runner)
  const selected = accounts.find(
    (account) => account.subscriptionId.toLowerCase() === subscriptionId.toLowerCase()
  )
  if (!selected) {
    throw new FoundryError('entra-identity')
  }
  return {
    kind: 'subscription',
    tenantId: selected.tenantId.toLowerCase(),
    subscriptionId: selected.subscriptionId.toLowerCase(),
    userFingerprint: selected.userFingerprint
  }
}
