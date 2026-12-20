import {
  FOUNDRY_WIRES,
  type FoundryWire
} from '../../../../../../shared/model-providers/foundry-connection'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function foundryEndpointPlaceholder(wire: FoundryWire, t: Translate) {
  return wire === 'anthropic-messages'
    ? t('foundry.anthropicExample', 'https://example.services.ai.azure.com/anthropic/v1/messages')
    : t('foundry.example', 'https://example.services.ai.azure.com')
}

export function FoundryWireSelect({
  wire,
  disabled,
  onChange
}: {
  wire: FoundryWire
  disabled: boolean
  onChange: (wire: FoundryWire) => void
}) {
  const t = useTranslate()
  const labels: Record<FoundryWire, string> = {
    'openai-responses': t('foundry.responses', 'OpenAI Responses'),
    'openai-chat-completions': t('foundry.chatCompletions', 'OpenAI Chat Completions'),
    'anthropic-messages': t('foundry.anthropicMessages', 'Claude Messages')
  }

  return (
    <div className="space-y-1">
      <Label htmlFor="foundry-wire">{t('foundry.wire', 'Model API')}</Label>
      <Select
        value={wire}
        onValueChange={(value) => {
          const selected = FOUNDRY_WIRES.find((option) => option === value)
          if (selected) {
            onChange(selected)
          }
        }}
        disabled={disabled}
      >
        <SelectTrigger
          id="foundry-wire"
          size="sm"
          className="w-full"
          aria-describedby={
            wire === 'openai-chat-completions' ? 'foundry-chat-tools-help' : undefined
          }
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FOUNDRY_WIRES.map((option) => (
            <SelectItem key={option} value={option}>
              {labels[option]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {wire === 'openai-chat-completions' && (
        <p id="foundry-chat-tools-help" className="text-settings-detail text-muted-foreground">
          {t(
            'foundry.chatToolsHelp',
            'Chat Completions does not support function tools with gpt-6.2-sol or gpt-6.3-astra. Select OpenAI Responses to use tools.'
          )}
        </p>
      )}
    </div>
  )
}
