import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { hasReachedAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { isNativeLocalLocation } from '../../../shared/execution-host/execution-host'
import { FOUNDRY_COPY } from '../../../shared/host-copy/foundry-host-copy'
import {
  FOUNDRY_PROVIDER,
  type FoundryConnection
} from '../../../shared/model-providers/foundry-connection'
import type { AgentCliVersionCheck } from '../../agent-launch/preflight/agent-cli-version-probe'
import { availableFoundryConnection } from '../../model-providers/foundry/connection-store'
import { FoundryError } from '../../model-providers/foundry/foundry-error'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import { writePiExtensionFile } from '../rpc/launch/pi-extension-file'

export const FOUNDRY_REQUEST = 'orca-foundry-inference-v1'

export const FOUNDRY_PROVIDER_SOURCE = `export default async function(pi) {
  const config = process.env.ORCA_PI_FOUNDRY
  if (!config) return
  const { id, deployment, wire } = JSON.parse(config)
  const responses = wire === 'openai-responses'
  const anthropic = wire === 'anthropic-messages'
  let ai
  let compat
  let loadFailure
  try {
    [ai, compat] = await Promise.all([
      import('@earendil-works/pi-ai'),
      import('@earendil-works/pi-ai/compat')
    ])
  } catch (error) {
    loadFailure = error instanceof Error ? error.message : 'unknown import failure'
  }
  const adapter = anthropic ? compat?.streamSimpleAnthropic
    : responses ? compat?.streamSimpleOpenAIResponses
      : compat?.streamSimpleOpenAICompletions
  if (!loadFailure && (!adapter || !ai?.createAssistantMessageEventStream)) {
    throw new Error('Microsoft Foundry could not find the required Pi 1.10.0 streaming functions.')
  }
  const label = anthropic ? 'Claude Messages' : responses ? 'Responses' : 'Chat Completions'
  const copy = ${JSON.stringify(FOUNDRY_COPY)}
  let ui
  pi.on('session_start', (_event, ctx) => { ui = ctx.ui })
  pi.registerProvider('${FOUNDRY_PROVIDER}', {
    name: 'Microsoft Foundry',
    api: 'orca-foundry-inference',
    apiKey: 'orca-managed',
    baseUrl: 'https://foundry.invalid/v1',
    models: [{
      id, name: 'Microsoft Foundry · ' + deployment + ' (' + label + ')',
      reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    }],
    streamSimple(model, context, options) {
      if (loadFailure) {
        throw new Error('Microsoft Foundry could not load the Pi 1.10.0 compatibility API: ' + loadFailure)
      }
      if (!adapter || !ai?.createAssistantMessageEventStream) {
        throw new Error('Microsoft Foundry could not find the required Pi 1.10.0 streaming functions.')
      }
      const result = ai.createAssistantMessageEventStream()
      let failure = copy.interrupted
      const stream = adapter({
        ...model,
        api: anthropic ? 'anthropic-messages' : responses ? 'openai-responses' : 'openai-completions',
        ...(anthropic ? { compat: {
          supportsMessageThreads: false, supportsEagerToolInputStreaming: false
        } } : responses ? {} : { compat: {
          supportsUsageInStreaming: true, maxTokensField: 'max_completion_tokens',
          supportsStore: false, supportsDeveloperRole: true
        } })
      }, context, {
        ...options, apiKey: 'orca-managed', maxRetries: 0,
        ...(responses ? {} : { cacheRetention: 'none' }),
        async fetch(_url, init) {
          const reply = await ui.input('${FOUNDRY_REQUEST}', model.id, { signal: init.signal, timeout: 10000 })
          if (!reply) {
            failure = copy.removed
            return new Response(null, { status: 409 })
          }
          const { port, token } = JSON.parse(reply)
          const response = await fetch('http://127.0.0.1:' + port + '/inference', {
            method: 'POST', signal: init.signal, body: init.body, redirect: 'error',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }
          })
          if (!response.ok) {
            const reason = response.headers.get('x-orca-foundry-error')
            const status = response.headers.get('x-orca-foundry-status')
            const stage = response.headers.get('x-orca-foundry-stage')
            const requestId = response.headers.get('x-orca-foundry-correlation-id')
            const wait = response.headers.get('retry-after')
            const knownStage = stage && ['configuration', 'authentication', 'network', 'inference', 'response'].includes(stage)
              ? stage
              : 'response'
            const knownRequestId = requestId && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(requestId)
              ? requestId
              : undefined
            failure = (status && /^[1-5][0-9]{2}$/.test(status) ? 'HTTP' + status + ' ' : '') + (copy[reason] || copy.response)
            if (wait && /^[0-9]{1,6}$/.test(wait) && Number(wait) <= 86400) failure += ' Retry after ' + wait + 's.'
            failure += ' Diagnostic: stage=' + knownStage + (knownRequestId ? '; request-id=' + knownRequestId : '')
          }
          return response
        }
      })
      async function forward() {
        for await (const event of stream) {
          if (event.type === 'error' && event.error.stopReason !== 'aborted') {
            const detail = event.error.rawStopReason === 'content_filter' ? copy['content-filter'] : failure
            event.error.errorMessage = 'Microsoft Foundry · ' + detail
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
    wire: connection.wire,
    extension: await writePiExtensionFile(directory, 'pi-responses.ts', FOUNDRY_PROVIDER_SOURCE)
  }
}

export async function piFoundryLaunch(
  { record, readOnly }: StructuredAgentLaunchBasis,
  release: AgentCliVersionCheck,
  exclude?: (record: StructuredAgentLaunchBasis['record']) => boolean
) {
  const selected = record.options?.model
  const connection =
    !readOnly && isNativeLocalLocation(record.location) && !exclude?.(record)
      ? await availableFoundryConnection()
      : null
  let foundry
  try {
    foundry = connection ? await foundryExtension(connection, release) : undefined
  } catch {
    if (selected?.startsWith(`${FOUNDRY_PROVIDER}/`)) {
      throw new Error('Microsoft Foundry extension could not be prepared for this chat.')
    }
    console.error(
      'Microsoft Foundry extension could not be prepared; it will not be available in Pi chats until fixed.'
    )
    return {}
  }
  if (
    selected?.startsWith(`${FOUNDRY_PROVIDER}/`) &&
    (!foundry || selected !== `${FOUNDRY_PROVIDER}/${foundry.id}`)
  ) {
    throw new FoundryError('removed')
  }
  return foundry ? { foundry } : {}
}
