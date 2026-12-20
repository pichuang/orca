import type { FoundryFailure } from '../model-providers/foundry-connection'

// Pi classifies the final message by text. Avoid transport retry phrases after a billable send.
export const FOUNDRY_COPY = {
  invalid: 'Check the request and try a new Pi chat.',
  endpoint: 'Enter a supported HTTPS Azure resource URL.',
  deployment: 'Enter the exact deployment name from Foundry.',
  key: 'Enter an API key for this resource.',
  storage: 'Unlock your OS keychain and review and save the connection in Settings.',
  conflict: 'The connection changed. Reopen Settings to check the deployment.',
  unauthorized: 'Check the API key. If the resource disables API keys, use Microsoft Entra ID.',
  'entra-cli': 'Install Azure CLI on this computer and make az available on PATH.',
  'entra-login': 'Run az login on this computer with an account in the resource tenant.',
  'entra-tenant':
    'The Azure CLI account is not authorized in this tenant. Sign in to the resource tenant.',
  'entra-identity':
    'The saved Azure CLI identity selection is unavailable. Reopen Settings and choose an available profile entry.',
  'entra-token':
    'Azure CLI could not provide a token. Check your CLI version, sign-in and network.',
  'entra-scope': 'Check that the token scope is supported by this resource and tenant.',
  'entra-unauthorized': 'Check your Azure CLI account, resource tenant and token scope.',
  'entra-role':
    'Check for Cognitive Services OpenAI User or an equivalent data-plane role, and any network restrictions.',
  'network-acl':
    'The resource denies network access. Connect from an allowed network or private endpoint.',
  forbidden: 'Check API key access and network restrictions on the resource.',
  missing: 'Check the resource URL, deployment name and selected API.',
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
  'bad-request': 'Foundry rejected the request. Check the input and model options.',
  'content-filter': 'Foundry blocked the request under its content policy.',
  'context-length': 'The request exceeds the context window.',
  response: 'Unexpected response. Check that the deployment supports the selected API.'
} satisfies Record<FoundryFailure, string>
