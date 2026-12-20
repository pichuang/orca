import { readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type {
  FoundryDiagnostic,
  FoundryIdentityOptionsResult,
  FoundryResult,
  FoundryState
} from '../../../shared/model-providers/foundry-connection'
import { desktopFoundryStore } from '../../model-providers/foundry/connection-store'
import { FoundryError } from '../../model-providers/foundry/foundry-error'
import {
  checkDeploymentConfiguration,
  testDeployment
} from '../../model-providers/foundry/inference'
import { listFoundryIdentityOptions } from '../../model-providers/foundry/azure-cli-profile'
import {
  discoverFoundryDeployments,
  FoundryDiscoveryError,
  listFoundrySubscriptions
} from '../../model-providers/foundry/deployment-discovery'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { isFullTrustUIRendererMainFrame } from '../ui'

// Older extensions embedded the deployment label. Only retire files named by their UUID.
async function retireLegacyExtensions() {
  const directory = join(getAppEnvironment().getPath('userData'), 'foundry')
  for (const file of await readdir(directory)) {
    if (
      file.startsWith('pi-') &&
      file.endsWith('.ts') &&
      z.uuid().safeParse(file.slice(3, -3)).success
    ) {
      await unlink(join(directory, file)).catch(() => undefined)
    }
  }
}

export function registerFoundryHandlers(ipc: IpcHandleRegistrar) {
  const store = desktopFoundryStore()
  const tests = new Map<number, { id: string; controller: AbortController }>()
  const discoveries = new Map<number, AbortController>()
  function failure(error: unknown): FoundryResult {
    const diagnostic =
      error instanceof FoundryError
        ? error.diagnostic()
        : ({ stage: 'configuration', failure: 'storage' } satisfies FoundryDiagnostic)
    return { error: diagnostic.failure, diagnostic }
  }
  async function run(
    event: IpcMainInvokeEvent,
    action: () => Promise<FoundryState>
  ): Promise<FoundryResult> {
    if (!isFullTrustUIRendererMainFrame(event)) {
      return failure(new FoundryError('forbidden'))
    }
    try {
      return { state: await action() }
    } catch (error) {
      return failure(error)
    }
  }
  async function change(action: () => Promise<FoundryState>) {
    const state = await action()
    for (const test of tests.values()) {
      test.controller.abort()
    }
    await retireLegacyExtensions().catch(() => undefined)
    return state
  }
  ipc.handle('foundry:list', (event) => run(event, () => store.list()))
  ipc.handle(
    'foundry:identities',
    async (event, refresh: unknown): Promise<FoundryIdentityOptionsResult> => {
      if (!isFullTrustUIRendererMainFrame(event)) {
        return { error: 'forbidden' }
      }
      if (refresh !== undefined && typeof refresh !== 'boolean') {
        return { error: 'invalid' }
      }
      try {
        return { identities: await listFoundryIdentityOptions(undefined, refresh === true) }
      } catch (error) {
        return { error: error instanceof FoundryError ? error.code : 'entra-token' }
      }
    }
  )
  async function discover(
    event: IpcMainInvokeEvent,
    action: (signal: AbortSignal) => Promise<unknown>
  ) {
    if (!isFullTrustUIRendererMainFrame(event)) {
      return { error: 'forbidden' }
    }
    const owner = event.sender.id
    discoveries.get(owner)?.abort()
    const controller = new AbortController()
    discoveries.set(owner, controller)
    const cancel = () => controller.abort()
    const navigate = ({
      isMainFrame,
      isSameDocument
    }: Electron.WebContentsDidStartNavigationEventParams) => {
      if (isMainFrame && !isSameDocument) {
        cancel()
      }
    }
    event.sender.once('destroyed', cancel)
    event.sender.on('did-start-navigation', navigate)
    try {
      return await action(controller.signal)
    } catch (error) {
      if (error instanceof FoundryDiscoveryError) {
        return { error: error.code }
      }
      if (controller.signal.aborted) {
        return { error: 'cancelled' }
      }
      return { error: 'response' }
    } finally {
      event.sender.off('destroyed', cancel)
      event.sender.off('did-start-navigation', navigate)
      if (discoveries.get(owner) === controller) {
        discoveries.delete(owner)
      }
    }
  }
  ipc.handle('foundry:subscriptions', (event, refresh: unknown) =>
    discover(event, async (signal) => {
      if (refresh !== undefined && typeof refresh !== 'boolean') {
        return { error: 'response' }
      }
      return listFoundrySubscriptions(signal, refresh === true)
    })
  )
  ipc.handle('foundry:discover-deployments', (event, raw: unknown) =>
    discover(event, async (signal) => {
      if (typeof raw !== 'string') {
        return { error: 'subscription' }
      }
      return discoverFoundryDeployments(raw, signal)
    })
  )
  ipc.handle('foundry:cancel-discovery', (event) => {
    if (isFullTrustUIRendererMainFrame(event)) {
      discoveries.get(event.sender.id)?.abort()
    }
  })
  ipc.handle('foundry:save', (event, input: unknown) =>
    run(event, () => change(() => store.save(input)))
  )
  ipc.handle('foundry:remove', (event, revision: unknown) =>
    run(event, () => change(() => store.remove(revision)))
  )
  ipc.handle('foundry:cancel', (event, id: unknown) => {
    if (!isFullTrustUIRendererMainFrame(event)) {
      return
    }
    const test = tests.get(event.sender.id)
    if (test && test.id === id) {
      test.controller.abort()
    }
  })
  async function runProbe(
    event: IpcMainInvokeEvent,
    input: unknown,
    raw: unknown,
    action: typeof testDeployment
  ) {
    return run(event, async () => {
      const parsed = z.uuid().safeParse(raw)
      if (!parsed.success) {
        throw new FoundryError('invalid')
      }
      const owner = event.sender.id
      tests.get(owner)?.controller.abort()
      const controller = new AbortController()
      tests.set(owner, { id: parsed.data, controller })
      const cancel = () => controller.abort()
      const navigate = ({
        isMainFrame,
        isSameDocument
      }: Electron.WebContentsDidStartNavigationEventParams) => {
        if (isMainFrame && !isSameDocument) {
          cancel()
        }
      }
      event.sender.once('destroyed', cancel)
      event.sender.on('did-start-navigation', navigate)
      try {
        return await action(store, input, controller.signal)
      } finally {
        event.sender.off('destroyed', cancel)
        event.sender.off('did-start-navigation', navigate)
        if (tests.get(owner)?.controller === controller) {
          tests.delete(owner)
        }
      }
    })
  }
  ipc.handle('foundry:check', (event, input: unknown, id: unknown) =>
    runProbe(event, input, id, checkDeploymentConfiguration)
  )
  ipc.handle('foundry:test', (event, input: unknown, id: unknown) =>
    runProbe(event, input, id, testDeployment)
  )
}
