import { z } from 'zod'
import { WEAPON_LABELS } from './beta2025Items'

export const takeoverItems = [
  'serum', 'weapon_knife', 'weapon_axe', 'weapon_bow', 'weapon_gun', 'weapon_bomb',
] as const
export const takeoverItemLabel = (item: typeof takeoverItems[number]) => item === 'serum' ? 'Serum' : WEAPON_LABELS[item]
const count = z.number().int().min(0).max(30)
export const takeoverTeamInput = z.object({
  rosterId: z.string().min(1).max(80),
  role: z.enum(['Survivor', 'Zombie', 'Whisperer']),
  items: z.object({ serum: count, weapon_knife: count, weapon_axe: count, weapon_bow: count, weapon_gun: count, weapon_bomb: count }),
  ambushes: count,
  revealed: z.boolean(),
})
export const takeoverInput = z.object({
  action: z.literal('takeover'),
  season: z.number().int(),
  lastSettledWeek: z.number().int().min(0).max(51),
  confirmed: z.literal(true),
  confirmSchedule: z.boolean(),
  /** "I'm the commissioner", needed only when the import stored none (lib/league/nativeSwitchAccess.ts). */
  confirmCommissioner: z.boolean().optional(),
  reason: z.string().trim().min(8).max(500),
  teams: z.array(takeoverTeamInput).min(2).max(50),
})
export type TakeoverInput = z.infer<typeof takeoverInput>

export function validateTakeoverTeamIds(input: TakeoverInput, rosterIds: string[]): string | null {
  const supplied = new Set(input.teams.map(team => team.rosterId))
  if (supplied.size !== input.teams.length || supplied.size !== rosterIds.length || rosterIds.some(id => !supplied.has(id))) {
    return 'The roster changed. Refresh and verify every team before taking over.'
  }
  const whisperers = input.teams.filter(team => team.role === 'Whisperer')
  if (whisperers.length < 1 || whisperers.length > 2) return 'Choose one or two existing Whisperers.'
  if (!input.teams.some(team => team.role === 'Survivor')) return 'No survivors remain. Confirm Horde takeover in the external snapshot instead.'
  if (input.teams.some(team => team.role !== 'Whisperer' && team.ambushes > 0)) return 'Only an existing Whisperer can carry remaining ambushes.'
  return null
}
