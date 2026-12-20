import type { FoundryDiagnostic } from '../../../../../../shared/model-providers/foundry-connection'
import type { Translate } from '@/i18n/use-translate'
import { foundryStage } from './foundry-error'

export function FoundryDiagnosticDetails({
  diagnostic,
  t
}: {
  diagnostic: FoundryDiagnostic
  t: Translate
}) {
  return (
    <span className="block">
      {t('foundry.diagnosticStage', 'Stage: {{stage}}', {
        stage: foundryStage(diagnostic.stage, t)
      })}
      {diagnostic.httpStatus !== undefined &&
        ` · ${t('foundry.httpStatus', 'HTTP {{status}}', { status: diagnostic.httpStatus })}`}
      {diagnostic.retryAfterSeconds !== undefined &&
        ` · ${t('foundry.wait', 'Try again in {{seconds}} seconds.', {
          seconds: diagnostic.retryAfterSeconds
        })}`}
      {diagnostic.correlationId &&
        ` · ${t('foundry.requestId', 'Request ID: {{id}}', {
          id: diagnostic.correlationId
        })}`}
    </span>
  )
}
