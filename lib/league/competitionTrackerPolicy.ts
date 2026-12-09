export function trackerLeagueMembership(
  leagueId: string,
  zombie: Array<{ leagueId: string }>,
  tournament: Array<{ leagueId: string | null }>,
  network: Array<{ leagueId: string }>,
): string[] {
  const group = zombie.length ? zombie : tournament.length ? tournament : network
  return [leagueId, ...group.flatMap(row => row.leagueId ? [row.leagueId] : [])]
}

export function importWriteAuthority(platform: string | null, native: boolean) {
  if (native) return { label: 'AllFantasy', imported: false }
  const labels: Record<string, string> = { sleeper: 'Sleeper', fantrax: 'Fantrax', espn: 'ESPN', yahoo: 'Yahoo', mfl: 'MFL' }
  return { label: labels[platform?.toLowerCase() ?? ''] ?? 'External host', imported: true }
}
