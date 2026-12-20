import type {
  FoundryApi,
  FoundryDraft,
  FoundryResult
} from '../../../../../../shared/model-providers/foundry-connection'
import { forgetHostModelCatalogSnapshots } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'

type Action = 'check' | 'test' | 'save' | 'remove'

export async function submitFoundryAction(
  api: FoundryApi,
  action: Action,
  draft: FoundryDraft,
  id: string
): Promise<FoundryResult | undefined> {
  try {
    if (action === 'check') {
      return await api.check(draft, id)
    }
    if (action === 'test') {
      return await api.test(draft, id)
    }
    const result =
      action === 'save' ? await api.save(draft) : await api.remove(draft.revision ?? '')
    if ('state' in result) {
      forgetHostModelCatalogSnapshots({ kind: 'local' }, ['pi'])
    }
    return result
  } catch {
    return undefined
  }
}
