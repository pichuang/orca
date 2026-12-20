import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type {
  FoundryResult,
  FoundryState
} from '../../../shared/model-providers/foundry-connection'
import { desktopFoundryStore, FoundryError } from '../../model-providers/foundry/connection-store'
import { testDeployment } from '../../model-providers/foundry/openai-v1'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { isFullTrustUIRendererMainFrame } from '../ui'

export function registerFoundryHandlers(ipc: IpcHandleRegistrar) {
  const store = desktopFoundryStore()
  const tests = new Map<number, { id: string; controller: AbortController }>()
  async function run(
    event: IpcMainInvokeEvent,
    action: () => Promise<FoundryState>
  ): Promise<FoundryResult> {
    if (!isFullTrustUIRendererMainFrame(event)) {
      return { error: 'forbidden' }
    }
    try {
      return { state: await action() }
    } catch (error) {
      return { error: error instanceof FoundryError ? error.code : 'storage' }
    }
  }
  async function change(action: () => Promise<FoundryState>) {
    const state = await action()
    for (const test of tests.values()) {
      test.controller.abort()
    }
    return state
  }
  ipc.handle('foundry:list', (event) => run(event, () => store.list()))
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
  ipc.handle('foundry:test', (event, input: unknown, raw: unknown) =>
    run(event, async () => {
      const parsed = z.uuid().safeParse(raw)
      if (!parsed.success) {
        throw new FoundryError('invalid')
      }
      const owner = event.sender.id
      tests.get(owner)?.controller.abort()
      const controller = new AbortController()
      tests.set(owner, { id: parsed.data, controller })
      const cancel = () => controller.abort()
      event.sender.once('destroyed', cancel)
      event.sender.once('did-start-navigation', cancel)
      try {
        return await testDeployment(store, input, controller.signal)
      } finally {
        event.sender.off('destroyed', cancel)
        event.sender.off('did-start-navigation', cancel)
        if (tests.get(owner)?.controller === controller) {
          tests.delete(owner)
        }
      }
    })
  )
}
