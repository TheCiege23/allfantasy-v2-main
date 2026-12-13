import type { RecentTrade } from './recentTrades'
import type { TriageBookRow } from '@/components/core-app/screens/Dash3ATriage'
import type { HomeTitleOdds } from './homeTitleOdds'
import { buildSeasonPulse, type PulseLeague } from './homeGuide'

export type OfferCount = { id: string; count: number }
export type LeagueNames = ReadonlyMap<string, string>

export function tradeLead(names: LeagueNames, offers: OfferCount[], trades: RecentTrade[], now: Date) {
  const offer = offers.filter((o) => names.has(o.id) && o.count > 0).sort((a, b) => b.count - a.count)[0]
  if (offer) return { id: offer.id, count: offer.count }
  // A completed deal is a price comparison, never an offer addressed to the viewer.
  const recent = trades.filter((t) => {
    const age = now.getTime() - Date.parse(t.acceptedAt)
    return names.has(t.leagueId) && (!t.status || t.status === 'processed') && age >= 0 && age <= 7 * 86400000
  }).sort((a, b) => Date.parse(b.acceptedAt) - Date.parse(a.acceptedAt))[0]
  return recent ? { id: recent.leagueId, count: 0 } : null
}

export function waiverLead(names: LeagueNames, book: TriageBookRow[], now: Date) {
  for (const player of book) {
    if (player.tone !== 'bad' || !player.startingIn) continue
    if (player.nextKickoffAt && Date.parse(player.nextKickoffAt) <= now.getTime()) continue
    const league = player.leagues.find((l) =>
      names.has(l.id) && l.slot === 'starter' && !l.bench?.length && !l.cover?.fill)
    if (league) return {
      id: league.id, player: player.name,
      injuredId: player.sport?.toUpperCase() === 'NFL' ? player.sleeperId ?? null : null,
    }
  }
  return null
}

export function seasonLead(names: LeagueNames, odds: HomeTitleOdds[], standings: PulseLeague[]) {
  const best = odds.filter((o) => names.has(o.id) && Number.isFinite(o.pct) && o.pct > 0 && o.pct <= 100 && o.week > 0)
    .sort((a, b) => b.pct - a.pct)[0]
  if (best) return { kind: 'odds' as const, ...best }
  const pulse = buildSeasonPulse(standings.filter((s) => names.has(s.id)))
  const row = pulse.best[0] ?? pulse.worst[0]
  return row ? { kind: 'rank' as const, ...row } : null
}
