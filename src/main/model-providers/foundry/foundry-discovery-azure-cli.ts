import { z } from 'zod'
import { runProcess } from '@orca/process-host'
import { buildWindowsCmdShimCommandLine } from '@orca/process-host/windows-command-line'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type {
  FoundryDiscoveryFailure,
  FoundrySubscription
} from '../../../shared/model-providers/foundry-deployment-discovery'
import { FoundryDiscoveryError } from './foundry-discovery-error'
import { getSystem32ExePath, resolveWindowsCommand } from '../../windows/windows-command-paths'

const ARM_SCOPE = 'https://management.azure.com/.default'
const SUBSCRIPTION_LIMIT = 256

const tokenSchema = lazyZodSchema(() =>
  z.strictObject({
    accessToken: z.string().regex(/^[A-Za-z0-9._~+/-]+=*$/),
    expires_on: z.number().int().positive()
  })
)
const subscriptionsSchema = lazyZodSchema(() =>
  z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string().min(1).max(256),
      state: z.string(),
      isDefault: z.boolean().optional()
    })
  )
)

type AzureCliRunner = (args: string[], signal: AbortSignal) => Promise<string>
type AccessToken = { token: string }

function classifyCliFailure(stderr: string): FoundryDiscoveryFailure {
  if (/AADSTS(?:50020|90072)\b/i.test(stderr)) {
    return 'entra-login'
  }
  if (/AADSTS(?:50058|50076|50079|50173|65001)\b|interaction_required|az login/i.test(stderr)) {
    return 'entra-login'
  }
  return 'entra-token'
}

async function runAzureCli(args: string[], signal: AbortSignal, maxOutputBytes = 256 * 1024) {
  const env = {
    ...process.env,
    AZURE_LOGGING_ENABLE_LOG_FILE: 'false',
    AZURE_CORE_COLLECT_TELEMETRY: 'false'
  }
  const az = resolveWindowsCommand('az', env)
  const shim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(az)
  const result = await runProcess({
    program: shim ? getSystem32ExePath('cmd.exe', env) : az,
    args: shim ? [buildWindowsCmdShimCommandLine(az, args)] : args,
    env,
    signal,
    timeoutMs: 12000,
    maxOutputBytes,
    killOnOutputLimit: true,
    windowsVerbatimArguments: shim,
    terminationBarrier: shim
  }).catch((error: unknown) => {
    if (signal.aborted) {
      throw new FoundryDiscoveryError('cancelled')
    }
    throw new FoundryDiscoveryError(
      error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
        ? 'entra-cli'
        : 'entra-token'
    )
  })
  signal.throwIfAborted()
  if (result.timedOut || result.outputTruncated) {
    throw new FoundryDiscoveryError('entra-token')
  }
  if (result.code !== 0) {
    throw new FoundryDiscoveryError(classifyCliFailure(result.stderr))
  }
  return result.stdout
}

export async function listFoundrySubscriptions(
  signal: AbortSignal,
  runner: AzureCliRunner = runAzureCli
) {
  let raw: string
  try {
    raw = await runner(
      [
        'account',
        'list',
        '--all',
        '--query',
        "[?state=='Enabled'].{id:id,name:name,state:state,isDefault:isDefault}",
        '--output',
        'json',
        '--only-show-errors'
      ],
      signal
    )
  } catch (error) {
    if (error instanceof FoundryDiscoveryError) {
      throw error
    }
    throw new FoundryDiscoveryError('entra-token')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new FoundryDiscoveryError('response')
  }
  const result = subscriptionsSchema.safeParse(parsed)
  if (!result.success) {
    throw new FoundryDiscoveryError('response')
  }
  const subscriptions = result.data.filter((item) => item.state === 'Enabled')
  const selected = subscriptions.find((item) => item.isDefault)
  subscriptions.sort(
    (left, right) =>
      Number(right.isDefault ?? false) - Number(left.isDefault ?? false) ||
      left.name.localeCompare(right.name)
  )
  return {
    subscriptions: subscriptions.slice(0, SUBSCRIPTION_LIMIT).map(({ id, name, isDefault }) => ({
      id,
      name,
      isDefault: isDefault ?? false
    })) satisfies FoundrySubscription[],
    selectedId: selected?.id ?? null,
    truncated: subscriptions.length > SUBSCRIPTION_LIMIT
  }
}

export async function getFoundryArmToken(
  subscriptionId: string,
  signal: AbortSignal,
  runner: AzureCliRunner = runAzureCli
): Promise<AccessToken> {
  const raw = await runner(
    [
      'account',
      'get-access-token',
      '--subscription',
      subscriptionId,
      '--scope',
      ARM_SCOPE,
      '--output',
      'json',
      '--query',
      '{accessToken:accessToken,expires_on:expires_on}',
      '--only-show-errors'
    ],
    signal
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new FoundryDiscoveryError('entra-token')
  }
  const result = tokenSchema.safeParse(parsed)
  if (!result.success || result.data.expires_on * 1000 <= Date.now()) {
    throw new FoundryDiscoveryError('entra-token')
  }
  return { token: result.data.accessToken }
}
