'use client'

import { useEffect, useState } from 'react'
import { KOTH_CROWN_MODES, type KingOfTheHillRules } from '@/lib/king-of-the-hill/rules'

/**
 * What the King of the Hill card in League Settings shows: who wears the crown, how the crown has moved this
 * season, and the rules in force. Every member sees it; only the commissioner gets the card's Edit button
 * (LeagueSettingsHubView), which opens KingOfTheHillRulesEditor in the same card.
 *
 * Read from GET /api/leagues/[leagueId]/king-of-the-hill, the same record the weekly crown run writes, so the
 * card can never name a different King than league chat did.
 */
type Status = {
  rules: KingOfTheHillRules
  season: number
  king: { teamName: string; sinceWeek: number | null } | null
  champion: { teamName: string } | null
  pastKings: Array<{ season: number; teamName: string }>
  history: Array<{
    week: number
    phase: 'regular' | 'playoffs'
    outcome: 'first_crown' | 'defended' | 'dethroned' | 'vacated' | 'no_decision'
    kingName: string
    previousKingName: string | null
    drops: Array<{ playerName: string; position: string; status: string }>
  }>
}

/** One line of the season's crown history, newest first on the card. */
export function kothHistoryLine(entry: Status['history'][number]): string {
  const when = entry.phase === 'playoffs' ? `Playoffs, week ${entry.week}` : `Week ${entry.week}`
  const lost = entry.drops.filter((drop) => drop.status !== 'skipped')
  const drops = lost.length ? ` ${entry.previousKingName ?? 'The old King'} lost ${lost.map((d) => `${d.playerName} (${d.position})`).join(', ')}.` : ''
  switch (entry.outcome) {
    case 'first_crown':
      return `${when}: ${entry.kingName} took the first crown.`
    case 'defended':
      return `${when}: ${entry.kingName} kept the crown.`
    case 'dethroned':
      return `${when}: ${entry.kingName} took the crown from ${entry.previousKingName ?? 'the King'}.${drops}`
    case 'vacated':
      return `${when}: the crown was open. ${entry.kingName} took it.${drops}`
    default:
      return `${when}: no scores yet, so the crown did not move.`
  }
}

export function kothRuleRows(rules: KingOfTheHillRules): Array<{ label: string; value: string }> {
  const drops = rules.dropCount
  return [
    { label: 'League type', value: rules.baseFormat === 'keeper' ? 'Keeper' : 'Redraft' },
    { label: 'How the King keeps the crown', value: KOTH_CROWN_MODES.find(({ id }) => id === rules.crownMode)?.label ?? rules.crownMode },
    { label: 'King’s weekly bonus', value: rules.crownBonus > 0 ? `+${rules.crownBonus} points` : 'No bonus' },
    { label: 'A dethroned King loses', value: drops === 0 ? 'No players' : drops === 1 ? 'Their top scorer' : `Their top ${drops} scorers, one per position` },
    { label: 'Dethroned in the playoffs', value: drops === 0 ? 'No players lost' : rules.playoffDrops ? 'Loses players too' : 'Keeps their players' },
    { label: 'King’s bonus in the playoffs', value: rules.crownBonus === 0 ? 'No bonus' : rules.playoffBonus ? 'Counts' : 'Does not count' },
  ]
}

export function KingOfTheHillSummary({ leagueId, refreshKey = 0 }: { leagueId: string; refreshKey?: number }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/king-of-the-hill`, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Could not load King of the Hill')
        setStatus(body as Status)
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load King of the Hill')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [leagueId, refreshKey])

  if (loading && !status) return <p className="af-lsh-card-body" role="status">Loading King of the Hill…</p>
  if (error && !status) return <p className="af-lsh-note" data-tone="error" role="alert">{error}</p>
  if (!status) return null

  const crown = status.champion
    ? `${status.champion.teamName} is the ${status.season} King of the Hill champion.`
    : status.king
      ? `${status.king.teamName} wears the crown${status.king.sinceWeek ? `, since week ${status.king.sinceWeek}` : ''}.`
      : 'No King yet. The highest-scoring team of the league’s first week takes the first crown.'
  const recent = [...status.history].reverse().slice(0, 6)

  return (
    <div data-testid="koth-card">
      <div className="af-lsh-card-body">
        <p style={{ fontSize: 16, fontWeight: 800 }} data-testid="koth-card-crown">{crown}</p>
      </div>
      <div className="af-lsh-grid">
        <div className="af-lsh-col">
          {kothRuleRows(status.rules).map((row) => (
            <div className="af-lsh-row" key={row.label}>
              <div className="af-lsh-row-copy"><span>{row.label}</span></div>
              <strong style={{ fontSize: 14, textAlign: 'right' }}>{row.value}</strong>
            </div>
          ))}
        </div>
        <div className="af-lsh-col">
          <div className="af-lsh-card-body" style={{ paddingTop: 14 }}>
            <p style={{ fontSize: 13, fontWeight: 800, marginBottom: 6 }}>This season’s crown</p>
            {recent.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--lsh-muted)' }}>The crown is decided when Week 1’s scores are final, and league chat is told each week.</p>
            ) : (
              <ul style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, listStyle: 'none', padding: 0, margin: 0 }} data-testid="koth-card-history">
                {recent.map((entry) => <li key={`${entry.phase}-${entry.week}`}>{kothHistoryLine(entry)}</li>)}
              </ul>
            )}
            {status.pastKings.length ? (
              <p style={{ fontSize: 13, color: 'var(--lsh-muted)', marginTop: 10 }} data-testid="koth-card-past">
                Past champions: {[...status.pastKings].reverse().map((k) => `${k.teamName} (${k.season})`).join(', ')}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
