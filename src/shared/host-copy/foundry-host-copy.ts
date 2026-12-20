import type { FoundryFailure } from '../model-providers/foundry-connection'

// Pi classifies the final message by text. Avoid transport retry phrases after a billable send.
export const FOUNDRY_COPY = {
  invalid: 'Check the request and try a new Pi chat.',
  endpoint: 'Enter a supported HTTPS Azure resource URL.',
  deployment: 'Enter the exact deployment name from Foundry.',
  key: 'Enter an API key for this resource.',
  storage: 'Unlock your OS keychain and review and save the connection in Settings.',
  conflict: 'The connection changed. Reopen Settings to check the deployment.',
  unauthorized:
    'Check the endpoint and deployment, then whether the resource allows API-key authentication, then verify the key. This 401 does not confirm that key authentication is disabled.',
  'entra-cli': 'Install Azure CLI on this computer and make az available on PATH.',
  'entra-login': 'Run az login on this computer with an account in the resource tenant.',
  'entra-tenant':
    'The Azure CLI account is not authorized in this tenant. Sign in to the resource tenant.',
  'entra-identity':
    'The saved Azure CLI identity selection is unavailable. Reopen Settings and choose an available profile entry.',
  'entra-token':
    'Azure CLI could not provide a token. Check your CLI version, sign-in and network.',
  'entra-scope': 'Check that the token scope is supported by this resource and tenant.',
  'entra-unauthorized':
    'Check Azure CLI sign-in and tenant, then verify the token scope and data-plane role. This 401 does not confirm the cause.',
  'entra-role':
    'The service reported PermissionDenied. Check for Cognitive Services OpenAI User or an equivalent data-plane role.',
  'entra-forbidden':
    'The cause of this 403 is unconfirmed. Check the resource and deployment, then the data-plane role, then network restrictions.',
  'local-auth-disabled':
    'The service explicitly rejected key-based authentication. Use Microsoft Entra ID for this resource.',
  'network-acl':
    'The resource denies network access. Connect from an allowed network or private endpoint.',
  forbidden:
    'The cause of this 403 is unconfirmed. Check the resource and deployment, then API-key access, then network restrictions.',
  missing: 'Check the resource URL, deployment name and selected API.',
  removed:
    'The saved deployment is unavailable. Open Settings, choose another deployment, and start a new Pi chat.',
  throttled: 'Check your quota or try again later.',
  dns: 'Check the resource hostname and DNS settings.',
  tls: 'Check the TLS certificate and network settings.',
  timeout: 'The request took too long. Check usage before trying again.',
  cancelled: 'Operation cancelled. If inference had started, it may still be billed.',
  network: 'Check the network connection from this computer.',
  server:
    'Foundry could not process the request. Check service health and usage before trying again.',
  interrupted: 'The response was interrupted. Check usage before trying again.',
  'bad-request': 'Foundry rejected the request. Check the input and model options.',
  'chat-tools-reasoning':
    'This GPT-6 reasoning deployment cannot use function tools or tool chats through Chat Completions. Select OpenAI Responses in Settings and start a new Pi chat.',
  'content-filter': 'Foundry blocked the request under its content policy.',
  'context-length': 'The request exceeds the context window.',
  incomplete: 'The deployment responded, but did not complete the request.',
  response: 'Unexpected response. Check that the deployment supports the selected API.'
} satisfies Record<FoundryFailure, string>
