export const SURVIVOR_DRAFT_IDOL_POLICY_KEY = 'survivorDraftIdolPolicy'
export const SURVIVOR_DRAFT_IDOL_PERCENT_MIN = 25
export const SURVIVOR_DRAFT_IDOL_PERCENT_MAX = 40

export type SurvivorDraftIdolPolicy = {
  holderPercentage: number
  allowMultiple: boolean
}

export const DEFAULT_SURVIVOR_DRAFT_IDOL_POLICY: SurvivorDraftIdolPolicy = {
  holderPercentage: 33,
  allowMultiple: false,
}

export function parseSurvivorDraftIdolPolicy(value: unknown): SurvivorDraftIdolPolicy | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { holderPercentage, allowMultiple } = value as Record<string, unknown>
  if (typeof holderPercentage !== 'number' || !Number.isInteger(holderPercentage) ||
      holderPercentage < SURVIVOR_DRAFT_IDOL_PERCENT_MIN || holderPercentage > SURVIVOR_DRAFT_IDOL_PERCENT_MAX ||
      typeof allowMultiple !== 'boolean') return null
  return { holderPercentage, allowMultiple }
}

export function readSurvivorDraftIdolPolicy(settings: unknown): SurvivorDraftIdolPolicy {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return DEFAULT_SURVIVOR_DRAFT_IDOL_POLICY
  return parseSurvivorDraftIdolPolicy((settings as Record<string, unknown>)[SURVIVOR_DRAFT_IDOL_POLICY_KEY]) ?? DEFAULT_SURVIVOR_DRAFT_IDOL_POLICY
}

export function survivorDraftHolderTarget(managerCount: number, holderPercentage: number): number {
  const min = Math.ceil(managerCount * SURVIVOR_DRAFT_IDOL_PERCENT_MIN / 100)
  const max = Math.floor(managerCount * SURVIVOR_DRAFT_IDOL_PERCENT_MAX / 100)
  return Math.min(max, Math.max(min, Math.round(managerCount * holderPercentage / 100)))
}

export function survivorDraftDrawCount(configuredCount: number, managerCount: number, policy: SurvivorDraftIdolPolicy): number {
  return Math.max(configuredCount, survivorDraftHolderTarget(managerCount, policy.holderPercentage))
}
