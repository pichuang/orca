import { runProcess } from '@orca/process-host'
import { buildWindowsCmdShimCommandLine } from '@orca/process-host/windows-command-line'
import type {
  FoundryFailure,
  FoundryTokenScope
} from '../../../shared/model-providers/foundry-connection'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { getSystem32ExePath, resolveWindowsCommand } from '../../windows/windows-command-paths'
import { FoundryError } from './foundry-error'

type AccessToken = { token: string; expiresAt: number }
export type FoundryTokenSource = (
  scope: FoundryTokenScope,
  signal: AbortSignal
) => Promise<AccessToken>

function parseToken(stdout: string): AccessToken {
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

export const readAzureCliToken: FoundryTokenSource = async (scope, signal) => {
  const env = {
    ...process.env,
    AZURE_LOGGING_ENABLE_LOG_FILE: 'false',
    AZURE_CORE_COLLECT_TELEMETRY: 'false'
  }
  const az = resolveWindowsCommand('az', env)
  const args = [
    'account',
    'get-access-token',
    '--scope',
    scope,
    '--output',
    'json',
    '--query',
    '{accessToken:accessToken,expires_on:expires_on}',
    '--only-show-errors'
  ]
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
  return parseToken(result.stdout)
}

export class FoundryEntraCache {
  private entry?: {
    revision: string
    scope: FoundryTokenScope
    controller: AbortController
    pending: Promise<AccessToken>
    token?: AccessToken
    validUntil?: number
    timer?: ReturnType<typeof setTimeout>
  }

  constructor(private readonly source: FoundryTokenSource) {}

  clear() {
    const entry = this.entry
    this.entry = undefined
    clearTimeout(entry?.timer)
    entry?.controller.abort()
  }

  get(revision: string, scope: FoundryTokenScope, signal: AbortSignal) {
    signal.throwIfAborted()
    let entry = this.entry
    if (
      entry?.revision !== revision ||
      entry.scope !== scope ||
      (entry.validUntil !== undefined && entry.validUntil <= Date.now())
    ) {
      this.clear()
      const controller = new AbortController()
      const refresh = {
        revision,
        scope,
        controller,
        pending: this.source(scope, controller.signal)
      }
      entry = this.entry = refresh
      void refresh.pending.then(
        (token) => {
          if (this.entry === refresh) {
            this.entry.token = token
            // CLI account changes are not observable here; limit reuse even for long-lived tokens.
            const now = Date.now()
            const ttl = Math.max(0, Math.min(300000, token.expiresAt - now - 60000))
            this.entry.validUntil = now + ttl
            this.entry.timer = setTimeout(() => this.clear(), ttl).unref()
          }
        },
        () => {
          if (this.entry === refresh) {
            this.clear()
          }
        }
      )
    }
    return waitForPromiseWithSignal(entry.pending, signal)
  }

  invalidate(token: AccessToken) {
    if (this.entry?.token === token) {
      this.clear()
    }
  }
}
