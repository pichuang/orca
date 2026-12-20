import { join } from 'node:path'
import { isNativeLocalLocation } from '../../../shared/execution-host/execution-host'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import { availableFoundryConnection } from '../../model-providers/foundry/connection-store'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { FoundryConnection } from '../../../shared/model-providers/foundry-connection'
import { hasReachedAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import type { AgentCliVersionCheck } from '../../agent-launch/preflight/agent-cli-version-probe'
import { writePiExtensionFile } from '../rpc/launch/pi-extension-file'

export const FOUNDRY_PROVIDER = 'orca-foundry'
export const FOUNDRY_REQUEST = 'orca-foundry-responses-v1'

export function foundryProviderSource({ id, deployment }: FoundryConnection) {
  return `import { streamSimple } from '@earendil-works/pi-ai'
export default function(pi) {
  let ui
  pi.on('session_start', (_event, ctx) => { ui = ctx.ui })
  pi.registerProvider('${FOUNDRY_PROVIDER}', {
    name: 'Microsoft Foundry',
    api: 'orca-foundry-responses',
    apiKey: 'orca-managed',
    baseUrl: 'https://foundry.invalid/v1',
    models: [{
      id: ${JSON.stringify(id)}, name: ${JSON.stringify(`Microsoft Foundry · ${deployment} (Responses)`)},
      reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    }],
    streamSimple(model, context, options) {
      return streamSimple({ ...model, api: 'openai-responses' }, context, {
        ...options, apiKey: 'orca-managed', maxRetries: 0,
        async fetch(_url, init) {
          const reply = await ui.input('${FOUNDRY_REQUEST}', model.id, { signal: init.signal, timeout: 10000 })
          if (!reply) { throw new Error('Select the Microsoft Foundry deployment again in Pi Chat.') }
          const { port, token } = JSON.parse(reply)
          return fetch('http://127.0.0.1:' + port + '/responses', {
            method: 'POST', signal: init.signal, body: init.body, redirect: 'error',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }
          })
        }
      })
    }
  })
}`
}

export async function foundryExtension(
  connection: FoundryConnection | null,
  release: AgentCliVersionCheck
) {
  if (
    !connection ||
    release.status !== 'ready' ||
    !hasReachedAppVersion(release.version, '1.10.0')
  ) {
    return undefined
  }
  const directory = join(getAppEnvironment().getPath('userData'), 'foundry')
  return {
    id: connection.id,
    extension: await writePiExtensionFile(
      directory,
      `pi-${connection.id}.ts`,
      foundryProviderSource(connection)
    )
  }
}

export async function piFoundryLaunch(
  { record, readOnly }: StructuredAgentLaunchBasis,
  release: AgentCliVersionCheck
) {
  const foundry =
    !readOnly && isNativeLocalLocation(record.location)
      ? await foundryExtension(await availableFoundryConnection(), release)
      : undefined
  const selected = record.options?.model
  if (
    selected?.startsWith(`${FOUNDRY_PROVIDER}/`) &&
    (!foundry || selected !== `${FOUNDRY_PROVIDER}/${foundry.id}`)
  ) {
    throw new Error(
      'Microsoft Foundry requires local Pi 1.10 or later, an unlocked keychain and the saved deployment. Select a model again.'
    )
  }
  return foundry ? { foundry } : {}
}
