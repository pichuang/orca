import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { hasReachedAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { isNativeLocalLocation } from '../../../shared/execution-host/execution-host'
import { FOUNDRY_COPY } from '../../../shared/host-copy/foundry-host-copy'
import type { FoundryConnection } from '../../../shared/model-providers/foundry-connection'
import type { AgentCliVersionCheck } from '../../agent-launch/preflight/agent-cli-version-probe'
import { availableFoundryConnection } from '../../model-providers/foundry/connection-store'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import { writePiExtensionFile } from '../rpc/launch/pi-extension-file'

export const FOUNDRY_PROVIDER = 'orca-foundry'
export const FOUNDRY_REQUEST = 'orca-foundry-responses-v1'

const SOURCE = `export default async function(pi) {
  const config = process.env.ORCA_PI_FOUNDRY
  delete process.env.ORCA_PI_FOUNDRY
  if (!config) return
  const ai = await import('@earendil-works/pi-ai').catch(() => null)
  if (!ai?.streamSimple || !ai.createAssistantMessageEventStream) return
  const { id, deployment } = JSON.parse(config)
  const copy = ${JSON.stringify(FOUNDRY_COPY)}
  let ui
  pi.on('session_start', (_event, ctx) => { ui = ctx.ui })
  pi.registerProvider('${FOUNDRY_PROVIDER}', {
    name: 'Microsoft Foundry',
    api: 'orca-foundry-responses',
    apiKey: 'orca-managed',
    baseUrl: 'https://foundry.invalid/v1',
    models: [{
      id, name: 'Microsoft Foundry · ' + deployment + ' (Responses)',
      reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    }],
    streamSimple(model, context, options) {
      const result = ai.createAssistantMessageEventStream()
      let failure = copy.interrupted
      const stream = ai.streamSimple({ ...model, api: 'openai-responses' }, context, {
        ...options, apiKey: 'orca-managed', maxRetries: 0,
        async fetch(_url, init) {
          const reply = await ui.input('${FOUNDRY_REQUEST}', model.id, { signal: init.signal, timeout: 10000 })
          if (!reply) {
            failure = copy.removed
            return new Response(null, { status: 409 })
          }
          const { port, token } = JSON.parse(reply)
          const response = await fetch('http://127.0.0.1:' + port + '/responses', {
            method: 'POST', signal: init.signal, body: init.body, redirect: 'error',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }
          })
          if (!response.ok) {
            const reason = response.headers.get('x-orca-foundry-error')
            const status = response.headers.get('x-orca-foundry-status')
            const wait = response.headers.get('retry-after')
            failure = (status ? 'HTTP' + status + ' ' : '') + (copy[reason] || copy.response)
            if (wait) failure += ' Retry after ' + wait + 's.'
          }
          return response
        }
      })
      async function forward() {
        for await (const event of stream) {
          if (event.type === 'error' && event.error.stopReason !== 'aborted') {
            event.error.errorMessage = 'Microsoft Foundry · ' + failure
          }
          result.push(event)
        }
        result.end()
      }
      void forward()
      return result
    }
  })
}`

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
    deployment: connection.deployment,
    extension: await writePiExtensionFile(directory, 'pi-responses.ts', SOURCE)
  }
}

export async function piFoundryLaunch(
  { record, readOnly }: StructuredAgentLaunchBasis,
  release: AgentCliVersionCheck,
  exclude?: (record: StructuredAgentLaunchBasis['record']) => boolean
) {
  const connection =
    !readOnly && isNativeLocalLocation(record.location) && !exclude?.(record)
      ? await availableFoundryConnection()
      : null
  const foundry = connection
    ? await foundryExtension(connection, release).catch(() => undefined)
    : undefined
  const selected = record.options?.model
  if (
    selected?.startsWith(`${FOUNDRY_PROVIDER}/`) &&
    (!foundry || selected !== `${FOUNDRY_PROVIDER}/${foundry.id}`)
  ) {
    throw new Error(FOUNDRY_COPY.removed)
  }
  return foundry ? { foundry } : {}
}
