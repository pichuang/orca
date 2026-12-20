import { expect, it } from 'vitest'
import { readPiRpcSessionOptions } from './rpc-options'

const models = [
  { provider: 'anthropic', id: 'sonnet', name: 'Claude Sonnet' },
  { provider: 'orca-foundry', id: 'old-connection', name: 'Microsoft Foundry · old-deployment' },
  {
    provider: 'orca-foundry',
    id: 'current-connection',
    name: 'Microsoft Foundry · current-deployment'
  }
]

async function readOptions(foundryId: string) {
  return readPiRpcSessionOptions(
    {
      request: async (command) =>
        command === 'get_available_models'
          ? { models }
          : {
              model: { provider: 'anthropic', id: 'sonnet' },
              sessionFile: '/session.json',
              isStreaming: false,
              isCompacting: false
            }
    },
    undefined,
    foundryId
  )
}

it('keeps the current Foundry label beside other Pi providers', async () => {
  const options = await readOptions('current-connection')
  expect(options.models.map(({ id, label }) => [id, label])).toEqual([
    ['anthropic/sonnet', 'Claude Sonnet'],
    ['orca-foundry/current-connection', 'Microsoft Foundry · current-deployment']
  ])
})

it('hides deployments that were not bound to an existing chat', async () => {
  const options = await readOptions('old-connection')
  expect(options.models.map(({ id }) => id)).toEqual([
    'anthropic/sonnet',
    'orca-foundry/old-connection'
  ])
})
