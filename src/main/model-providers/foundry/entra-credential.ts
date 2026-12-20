import { runProcess } from '@orca/process-host'
import { buildWindowsCmdShimCommandLine } from '@orca/process-host/windows-command-line'
import type {
  FoundryFailure,
  FoundryTokenScope
} from '../../../shared/model-providers/foundry-connection'
import { getSystem32ExePath, resolveWindowsCommand } from '../../windows/windows-command-paths'
import { FoundryError } from './foundry-error'
import type { FoundryTokenIdentity } from './azure-cli-profile'

export type FoundryAccessToken = { token: string; expiresAt: number }
export type FoundryTokenSource = (
  scope: FoundryTokenScope,
  signal: AbortSignal,
  identity: FoundryTokenIdentity
) => Promise<FoundryAccessToken>

function parseToken(stdout: string): FoundryAccessToken {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    throw new FoundryError('entra-token')
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('accessToken' in value) ||
    typeof value.accessToken !== 'string' ||
    !/^[A-Za-z0-9._~+/-]+=*$/.test(value.accessToken) ||
    !('expires_on' in value) ||
    typeof value.expires_on !== 'number' ||
    !Number.isSafeInteger(value.expires_on) ||
    value.expires_on * 1000 <= Date.now()
  ) {
    throw new FoundryError('entra-token')
  }
  return { token: value.accessToken, expiresAt: value.expires_on * 1000 }
}

function cliFailure(stderr: string): FoundryFailure {
  if (/AADSTS(?:50020|90072)\b/i.test(stderr)) {
    return 'entra-tenant'
  }
  if (/AADSTS(?:500011|70011)\b|invalid_scope/i.test(stderr)) {
    return 'entra-scope'
  }
  if (/AADSTS(?:50058|50076|50079|50173|65001)\b|interaction_required|az login/i.test(stderr)) {
    return 'entra-login'
  }
  return 'entra-token'
}

export async function runAzureCli(args: string[], signal: AbortSignal) {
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
    maxOutputBytes: 64 * 1024,
    killOnOutputLimit: true,
    windowsVerbatimArguments: shim,
    terminationBarrier: shim
  }).catch((error: unknown) => {
    // Neither CLI output stream may cross the host boundary, including through Error.cause.
    if (signal.aborted) {
      throw new FoundryError(
        signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled',
        undefined,
        undefined,
        'authentication'
      )
    }
    throw new FoundryError(
      error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
        ? 'entra-cli'
        : 'entra-token'
    )
  })
  signal.throwIfAborted()
  if (result.timedOut) {
    throw new FoundryError('entra-token')
  }
  if (result.outputTruncated) {
    throw new FoundryError('entra-token')
  }
  if (result.code !== 0) {
    throw new FoundryError(cliFailure(result.stderr))
  }
  return result.stdout
}

export function buildAzureCliTokenArgs(scope: FoundryTokenScope, identity: FoundryTokenIdentity) {
  const selectionArgs =
    identity.kind === 'subscription'
      ? ['--subscription', identity.subscriptionId]
      : identity.kind === 'tenant'
        ? ['--tenant', identity.tenantId]
        : []
  return [
    'account',
    'get-access-token',
    '--scope',
    scope,
    ...selectionArgs,
    '--output',
    'json',
    '--query',
    '{accessToken:accessToken,expires_on:expires_on}',
    '--only-show-errors'
  ]
}

export const readAzureCliToken: FoundryTokenSource = async (scope, signal, identity) => {
  return parseToken(await runAzureCli(buildAzureCliTokenArgs(scope, identity), signal))
}
