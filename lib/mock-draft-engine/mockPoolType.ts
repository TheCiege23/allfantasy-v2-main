/** The stored mock pool setting: 'rookies' (setup form), 'rookie' or 'rookies_only'. */
export function isRookiesOnlyMockPool(poolType: unknown): boolean {
  const v = String(poolType ?? '').trim().toLowerCase()
  return v === 'rookies' || v === 'rookie' || v === 'rookies_only'
}
