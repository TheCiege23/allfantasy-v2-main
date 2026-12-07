export const DEFAULT_IN_SEASON_IDLE_DAYS = 14
export type ManagerFollowUpPolicy = { inSeasonDays: number; offseasonDays: number }

const readDays = (value: unknown, fallback: number, minimum: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 180 ? value : fallback

export function readManagerFollowUpPolicy(settings: unknown): ManagerFollowUpPolicy {
  const root = settings && typeof settings === 'object' ? settings as Record<string, unknown> : {}
  const raw = root.commissionerManagerFollowUp as Partial<ManagerFollowUpPolicy> | undefined
  return {
    inSeasonDays: readDays(raw?.inSeasonDays, DEFAULT_IN_SEASON_IDLE_DAYS, 1),
    offseasonDays: readDays(raw?.offseasonDays, 0, 0),
  }
}

export function parseManagerFollowUpPolicy(value: Record<string, unknown>): ManagerFollowUpPolicy | null {
  const inSeasonDays = readDays(value.inSeasonDays, -1, 1)
  const offseasonDays = readDays(value.offseasonDays, -1, 0)
  return inSeasonDays >= 0 && offseasonDays >= 0 ? { inSeasonDays, offseasonDays } : null
}

export const MANAGER_CONTACT_ACTION = 'commissioner_manager_contact'
