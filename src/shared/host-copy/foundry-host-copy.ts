import type { FoundryFailure } from '../model-providers/foundry-connection'

// Pi classifies the final message by text. Avoid transport retry phrases after a billable send.
export const FOUNDRY_COPY = {
  invalid: 'Check the request and try a new Pi chat.',
  endpoint: 'Enter a supported HTTPS Azure resource URL.',
  deployment: 'Enter the exact deployment name from Foundry.',
  key: 'Enter an API key for this resource.',
  storage: 'Unlock your OS keychain or replace the API key in Settings.',
  conflict: 'The connection changed. Reopen Settings to check the deployment.',
  unauthorized: 'Check the API key for this resource.',
  forbidden: 'Check API key access and network restrictions on the resource.',
  missing: 'Check the resource URL, deployment name and Responses support.',
  removed: 'Check the saved deployment and open a new Pi chat with Pi 1.10 or later.',
  throttled: 'Check your quota or try again later.',
  dns: 'Check the resource hostname and DNS settings.',
  tls: 'Check the TLS certificate and network settings.',
  timeout: 'The request took too long. Check usage before trying again.',
  cancelled: 'Request cancelled. The request may still be billed.',
  network: 'Check the network connection from this computer.',
  server:
    'Foundry could not process the request. Check service health and usage before trying again.',
  interrupted: 'The response was interrupted. Check usage before trying again.',
  response: 'Unexpected response. Check GPT Responses support for this deployment.'
} satisfies Record<FoundryFailure, string>
