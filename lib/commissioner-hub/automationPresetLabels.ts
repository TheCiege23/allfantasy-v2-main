/**
 * What each automation is called, in both languages. Pure and client-safe: the plan
 * (`automationPreset.ts`) and Chimmy's confirm card (`lib/chimmy/actions/cardText.ts`) both read it.
 */
import type { AutoHandoverTarget } from '@/lib/inactive-manager/autoHandover'

export type PresetStep =
  | { key: 'fill_empty_starters'; on: boolean }
  | { key: 'draft_as_me'; on: boolean }
  | { key: 'eliminated_lineups'; on: boolean }
  | { key: 'ir_auto_move'; on: boolean }
  | { key: 'tanking_monitor'; on: boolean }
  | { key: 'rookie_draft_opens'; on: boolean }
  | { key: 'rookie_draft_starts'; days: 7 | null }
  | { key: 'live_rookie_order'; on: boolean }
  | { key: 'auto_handover'; rule: { days: 14; to: AutoHandoverTarget } | null }

export const PRESET_LABELS: Record<PresetStep['key'], string> = {
  fill_empty_starters: 'Fill empty starting spots before lock',
  draft_as_me: 'Missed picks made the way the manager drafts',
  eliminated_lineups: 'Lineup minimums for eliminated teams',
  ir_auto_move: 'Move healthy players off IR',
  tanking_monitor: 'Anti-tanking monitor',
  rookie_draft_opens: 'Rookie draft opens itself',
  rookie_draft_starts: 'Rookie draft starts itself 7 days after it opens',
  live_rookie_order: 'Rookie draft order kept up to date',
  auto_handover: 'Hand over a team after 14 days with no activity',
}

export const PRESET_LABELS_ES: Record<PresetStep['key'], string> = {
  fill_empty_starters: 'Llenar puestos titulares vacíos antes del cierre',
  draft_as_me: 'Picks perdidos hechos como drafta el mánager',
  eliminated_lineups: 'Alineación mínima para equipos eliminados',
  ir_auto_move: 'Sacar de IR a los jugadores sanos',
  tanking_monitor: 'Monitor anti-tanking',
  rookie_draft_opens: 'El draft de novatos se abre solo',
  rookie_draft_starts: 'El draft de novatos empieza solo 7 días después de abrirse',
  live_rookie_order: 'Orden del draft de novatos siempre al día',
  auto_handover: 'Pasar un equipo tras 14 días sin actividad',
}

export function presetStepLabel(step: PresetStep, lang: 'en' | 'es'): string {
  const es = lang === 'es'
  const labels = es ? PRESET_LABELS_ES : PRESET_LABELS
  if (step.key === 'auto_handover') {
    if (!step.rule) return es ? 'Dejar de pasar equipos sin actividad' : 'Stop handing over teams with no activity'
    const to = step.rule.to === 'autopilot' ? (es ? 'al piloto automático de Chimmy' : 'to Chimmy autopilot') : es ? 'a AllFantasy' : 'to AllFantasy'
    return `${labels.auto_handover}, ${to}`
  }
  if ('on' in step && !step.on) return `${es ? 'Desactivar' : 'Turn off'}: ${labels[step.key].toLowerCase()}`
  return labels[step.key]
}
