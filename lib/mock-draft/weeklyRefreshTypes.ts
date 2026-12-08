export const MOCK_REFRESH_INPUT_TYPES = ['managerHistory', 'rosters', 'rankings', 'playerNews'] as const
export const MOCK_REFRESH_CHANGE_TYPES = [...MOCK_REFRESH_INPUT_TYPES, 'draftBoard'] as const
export type MockRefreshChange = (typeof MOCK_REFRESH_CHANGE_TYPES)[number]

export type MockWeeklyRefreshStatus = {
  enabled: boolean
  canManage: boolean
  checkedAt: string | null
  changedAt: string | null
  changes: MockRefreshChange[]
}
