import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'

export type FoundryAction = 'test' | 'save' | 'remove'

export function FoundryConnectionActions({
  busy,
  confirm,
  connected,
  enabled,
  onCancelTest,
  onConfirmChange,
  onRun
}: {
  busy: FoundryAction | null
  confirm: boolean
  connected: boolean
  enabled: boolean
  onCancelTest: () => void
  onConfirmChange: (confirm: boolean) => void
  onRun: (action: FoundryAction) => void
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-2">
      {confirm ? (
        <>
          <Button
            type="button"
            ref={(button) => button?.focus({ preventScroll: true })}
            variant="destructive"
            size="sm"
            onClick={(event) => {
              event.preventDefault()
              onRun('remove')
            }}
          >
            {t('foundry.confirm', 'Remove connection')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onConfirmChange(false)}>
            {t('foundry.cancel', 'Cancel')}
          </Button>
        </>
      ) : (
        <>
          <Button type="submit" size="sm" disabled={!enabled || !!busy}>
            {t('foundry.save', 'Save')}
          </Button>
          {busy === 'test' ? (
            <Button type="button" size="sm" variant="ghost" onClick={onCancelTest}>
              {t('foundry.stop', 'Cancel test')}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!enabled || !!busy}
              onClick={() => onRun('test')}
            >
              {t('foundry.test', 'Test deployment')}
            </Button>
          )}
          {connected && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!!busy}
              onClick={() => onConfirmChange(true)}
            >
              {t('foundry.remove', 'Remove')}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
