import type { MutableRefObject } from 'react'
import type {
  FoundryApi,
  FoundryState
} from '../../../../../../shared/model-providers/foundry-connection'
import type { Translate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'

export type FoundryAction = 'check' | 'test' | 'save' | 'remove'

type Props = {
  api: FoundryApi
  busy: FoundryAction | null
  state?: FoundryState
  confirm: boolean
  setConfirm(value: boolean): void
  cancelConfirm(): void
  probe: MutableRefObject<string | null>
  removeButtonRef: MutableRefObject<HTMLButtonElement | null>
  saveButtonRef: MutableRefObject<HTMLButtonElement | null>
  run(action: FoundryAction): void
  t: Translate
}

export function FoundryActionButtons({
  api,
  busy,
  state,
  confirm,
  setConfirm,
  cancelConfirm,
  probe,
  removeButtonRef,
  saveButtonRef,
  run,
  t
}: Props) {
  return confirm ? (
    <>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={(event) => {
          event.preventDefault()
          run('remove')
        }}
      >
        {t('foundry.confirm', 'Remove connection')}
      </Button>
      <Button
        type="button"
        ref={(button) => button?.focus({ preventScroll: true })}
        variant="ghost"
        size="sm"
        onClick={cancelConfirm}
      >
        {t('foundry.cancel', 'Cancel')}
      </Button>
    </>
  ) : (
    <>
      <Button ref={saveButtonRef} key="save" type="submit" size="sm" disabled={!state || !!busy}>
        {t('foundry.save', 'Save')}
      </Button>
      {busy === 'test' || busy === 'check' ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            if (probe.current) {
              void api.cancel(probe.current)
            }
          }}
        >
          {busy === 'check'
            ? t('foundry.stopCheck', 'Cancel check')
            : t('foundry.stop', 'Cancel test')}
        </Button>
      ) : (
        <>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!state || !!busy}
            onClick={() => run('check')}
          >
            {t('foundry.check', 'Check settings')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!state || !!busy}
            onClick={() => run('test')}
          >
            {t('foundry.test', 'Test deployment')}
          </Button>
        </>
      )}
      {state?.connection && (
        <Button
          type="button"
          ref={removeButtonRef}
          variant="ghost"
          size="sm"
          disabled={!!busy}
          onClick={() => setConfirm(true)}
        >
          {t('foundry.remove', 'Remove')}
        </Button>
      )}
    </>
  )
}
