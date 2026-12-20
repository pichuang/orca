import type { FoundryTokenScope } from '../../../shared/model-providers/foundry-connection'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { FoundryTokenIdentity } from './azure-cli-profile'
import type { FoundryAccessToken, FoundryTokenSource } from './entra-credential'

type CacheEntry = {
  controller: AbortController
  pending: Promise<FoundryAccessToken>
  token?: FoundryAccessToken
  validUntil?: number
  timer?: ReturnType<typeof setTimeout>
}

export class FoundryEntraCache {
  private readonly entries = new Map<string, CacheEntry>()

  constructor(private readonly source: FoundryTokenSource) {}

  clear() {
    for (const entry of this.entries.values()) {
      clearTimeout(entry.timer)
      entry.controller.abort()
    }
    this.entries.clear()
  }

  get(
    revision: string,
    scope: FoundryTokenScope,
    identity: FoundryTokenIdentity,
    signal: AbortSignal
  ) {
    signal.throwIfAborted()
    const key = JSON.stringify([
      revision,
      scope,
      identity.kind,
      identity.tenantId,
      identity.subscriptionId,
      identity.userFingerprint
    ])
    let entry = this.entries.get(key)
    if (!entry || (entry.validUntil !== undefined && entry.validUntil <= Date.now())) {
      if (entry) {
        this.entries.delete(key)
        clearTimeout(entry.timer)
        entry.controller.abort()
      }
      const controller = new AbortController()
      const refresh: CacheEntry = {
        controller,
        pending: this.source(scope, controller.signal, identity)
      }
      entry = refresh
      this.entries.set(key, entry)
      void refresh.pending.then(
        (token) => {
          if (this.entries.get(key) === refresh) {
            refresh.token = token
            const now = Date.now()
            const ttl = Math.max(0, Math.min(300000, token.expiresAt - now - 60000))
            refresh.validUntil = now + ttl
            refresh.timer = setTimeout(() => {
              if (this.entries.get(key) === refresh) {
                this.entries.delete(key)
              }
            }, ttl).unref()
          }
        },
        () => {
          if (this.entries.get(key) === refresh) {
            this.entries.delete(key)
          }
        }
      )
    }
    return waitForPromiseWithSignal(entry.pending, signal)
  }

  invalidate(token: FoundryAccessToken) {
    for (const [key, entry] of this.entries) {
      if (entry.token === token) {
        this.entries.delete(key)
        clearTimeout(entry.timer)
      }
    }
  }
}
