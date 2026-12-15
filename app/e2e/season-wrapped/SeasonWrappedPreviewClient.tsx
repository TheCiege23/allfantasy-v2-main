'use client'

import { useMemo, useState } from 'react'
import { SeasonWrappedDeck } from '@/components/league/SeasonWrappedDeck'
import { translations } from '@/lib/i18n/translations'
import { computeSeasonRecap, type SeasonRecapInput } from '@/lib/season-recap/computeSeasonRecap'
import { buildSeasonWrappedSlides } from '@/lib/season-recap/seasonWrappedSlides'

/** A sample finished season with every award present. Not a real league. */
function sampleSeason(long: boolean): SeasonRecapInput {
  const names = long
    ? ['The Commissioner’s Extremely Long Team Name', 'Waiver Wire Wizards of the Greater Metropolitan Area', 'Fourth & Long', 'Gridiron Ghosts']
    : ['Bench Mob', 'Waiver Wire Wizards', 'Fourth & Long', 'Gridiron Ghosts']
  const team = (rosterId: string, name: string, ownerId: string, wins: number, losses: number, pointsFor: number, playoffSeed: number | null) => ({
    rosterId, name, ownerId, wins, losses, ties: 0, pointsFor, pointsAgainst: 0, playoffSeed,
  })
  return {
    leagueId: 'preview-league',
    season: 2026,
    sport: 'NFL',
    playoffStartWeek: 5,
    teams: [
      team('r1', names[0]!, 'o1', 3, 1, 480.4, 1),
      team('r2', names[1]!, 'o2', 2, 2, 470.2, 2),
      team('r3', names[2]!, 'o3', 2, 2, 430.6, null),
      team('r4', names[3]!, 'o4', 1, 3, 400.8, null),
    ],
    regularGames: [
      { week: 1, homeRosterId: 'r1', awayRosterId: 'r2', homeScore: 120.2, awayScore: 119.7 },
      { week: 1, homeRosterId: 'r3', awayRosterId: 'r4', homeScore: 100.1, awayScore: 90.4 },
      { week: 2, homeRosterId: 'r1', awayRosterId: 'r3', homeScore: 150.3, awayScore: 80.1 },
      { week: 2, homeRosterId: 'r2', awayRosterId: 'r4', homeScore: 110.5, awayScore: 100.2 },
      { week: 3, homeRosterId: 'r1', awayRosterId: 'r4', homeScore: 100.4, awayScore: 110.9 },
      { week: 3, homeRosterId: 'r2', awayRosterId: 'r3', homeScore: 120.6, awayScore: 125.3 },
    ],
    championRosterId: 'r2',
    runnerUpRosterId: 'r1',
    playoffRosterIds: ['r1', 'r2'],
    lowerBracketFinal: { mode: 'toilet_bowl', winnerRosterId: 'r3', loserRosterId: 'r4' },
    trades: [{ tradeId: 't1', executedAt: null, sides: [{ rosterId: 'r1', valueIn: 900, valueOut: 600 }, { rosterId: 'r3', valueIn: 600, valueOut: 900 }] }],
    pickups: [{ rosterId: 'r2', playerId: 'p1', playerName: 'Jordan Reed', position: 'RB', pickupWeek: 1, pointsAfter: 64.2, weeksCounted: 3 }],
    priorSeasonByOwnerId: { o1: { wins: 1, losses: 3, ties: 0 } },
    computedAt: '2027-01-10T00:00:00.000Z',
  }
}

export function SeasonWrappedPreviewClient({ language, long }: { language: 'en' | 'es'; long: boolean }) {
  const [open, setOpen] = useState(true)
  const slides = useMemo(() => buildSeasonWrappedSlides(computeSeasonRecap(sampleSeason(long)), language), [language, long])
  const t = (key: string, vars: Record<string, string | number> = {}) =>
    ((translations as unknown as Record<string, Record<string, string>>)[language]?.[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''))
  return (
    <main style={{ padding: 16 }}>
      <button type="button" onClick={() => setOpen(true)} data-testid="season-wrapped-play" style={{ minHeight: 44, padding: '0 16px' }}>
        ▶ {t('seasonRecap.wrapped.play')}
      </button>
      {open ? <SeasonWrappedDeck leagueId="preview-league" season={2026} slides={slides} language={language} t={t} onClose={() => setOpen(false)} /> : null}
    </main>
  )
}
