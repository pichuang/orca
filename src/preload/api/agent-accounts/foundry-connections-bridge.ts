import { ipcRenderer } from 'electron'
import type { FoundryApi } from '../../../shared/model-providers/foundry-connection'

export const foundryApi: FoundryApi = {
  list: () => ipcRenderer.invoke('foundry:list'),
  save: (input) => ipcRenderer.invoke('foundry:save', input),
  remove: (revision) => ipcRenderer.invoke('foundry:remove', revision),
  test: (input, id) => ipcRenderer.invoke('foundry:test', input, id),
  cancel: (id) => ipcRenderer.invoke('foundry:cancel', id),
  discovery: {
    listSubscriptions: () => ipcRenderer.invoke('foundry:subscriptions'),
    discoverDeployments: (subscriptionId) =>
      ipcRenderer.invoke('foundry:discover-deployments', subscriptionId),
    cancel: () => ipcRenderer.invoke('foundry:cancel-discovery')
  }
}
