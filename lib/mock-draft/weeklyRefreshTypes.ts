export const MOCK_REFRESH_CHANGE_TYPES = ['managerHistory', 'rosters', 'rankings', 'playerNews'] as const
export type MockRefreshChange = (typeof MOCK_REFRESH_CHANGE_TYPES)[number]

export type MockWeeklyRefreshStatus = {
  enabled: boolean
  canManage: boolean
  checkedAt: string | null
  changedAt: string | null
  changes: MockRefreshChange[]
}
