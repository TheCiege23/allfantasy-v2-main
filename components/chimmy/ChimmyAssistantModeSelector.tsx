'use client'

import { BarChart3, Crown, Shield, TrendingUp, Zap } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { chimmyShellMessages } from '@/lib/core-app/messages/chimmyShell'
import {
  CHIMMY_ASSISTANT_MODE_VALUES,
  type ChimmyAssistantMode,
} from '@/lib/chimmy-chat/assistant-mode'

type ChimmyAssistantModeSelectorProps = {
  enabled: boolean
  value: ChimmyAssistantMode
  onChange: (nextMode: ChimmyAssistantMode) => void
}

/** The names are in the catalog, keyed by mode: `m[mode]` and `m[`${mode}Note`]`. */
const MODE_ICON: Record<ChimmyAssistantMode, React.ComponentType<{ className?: string }>> = {
  fast_take: Zap,
  deep_analysis: BarChart3,
  commissioner_view: Shield,
  dynasty_lens: Crown,
  dfs_upside: TrendingUp,
}

export default function ChimmyAssistantModeSelector({
  enabled,
  value,
  onChange,
}: ChimmyAssistantModeSelectorProps) {
  const m = useMessages(chimmyShellMessages)
  if (!enabled) return null

  return (
    <div
      className="flex flex-col gap-1.5"
      data-testid="chimmy-assistant-mode-wrap"
    >
      <span className="text-[11px] uppercase tracking-wide text-white/50">{m.mode}</span>
      <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5">
        {CHIMMY_ASSISTANT_MODE_VALUES.map((mode) => {
          const Icon = MODE_ICON[mode]
          const isActive = mode === value
          return (
            <button
              key={mode}
              type="button"
              data-testid={`chimmy-mode-pill-${mode}`}
              onClick={() => onChange(mode)}
              className={[
                'flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-center transition-all duration-150',
                isActive
                  ? 'border-cyan-500 bg-cyan-500/10 text-cyan-100'
                  : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.07] hover:text-white/75',
              ].join(' ')}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="text-[11px] font-semibold leading-tight">{m[mode]}</span>
              <span className="text-[11px] leading-tight opacity-85">{m[`${mode}Note`]}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
