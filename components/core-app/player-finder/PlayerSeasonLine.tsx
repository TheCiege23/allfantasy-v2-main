'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { InfoTip } from '@/components/core-app/InfoTip'
import { corePartsMessages } from '@/lib/core-app/messages/coreParts'
import type { SectionState } from '@/lib/core-app/leagueHome'
import { playerFinderMessages } from '@/lib/core-app/messages/playerFinder'
import type { RestOfSeason } from '@/lib/core-app/playerDepth'
import { finderCopy } from '@/lib/core-app/playerFinderCopy'
import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages } from '@/lib/i18n/player-page-copy'
import { seasonLines } from '@/lib/player-page/seasonLine'

type SeasonRow = { season: string; stats: Record<string, string> }

/** "2026-27" for the winter sports, whose season is stored under the year it starts in; "2026" for baseball. */
export function seasonName(sport: string, season: string): string {
  const year = Number(season)
  if (sport === 'MLB' || !/^\d{4}$/.test(season) || !Number.isFinite(year)) return season
  return `${season}-${String((year + 1) % 100).padStart(2, '0')}`
}

/** "31 games · 23.5 points per game …" for one past season, in the words the public player page uses. */
export function seasonLineText(sport: string, position: string | null, row: SeasonRow, language: string): string | null {
  const labels = messagesFor(playerPageMessages, language)
  const lines = seasonLines(sport, position, row.stats)
  return lines.length > 0 ? lines.map((l) => `${labels[l.label]} ${l.value}`).join(' · ') : null
}

/**
 * This season for a basketball, hockey or baseball player: the four numbers his position is judged on, the
 * same four his public page shows, and what we project from here.
 *
 * Football's "This season" card (PlayerSeasonCard.tsx) is a bar per WEEK against that week's projection. These
 * sports have no weeks on file, so it could only ever say it had nothing.
 *
 * On a computer the projections are the stat tiles above, so they are drawn here on phones only, where those
 * tiles are hidden.
 */
export function PlayerSeasonLine({
  sport,
  position,
  stats,
  baseline,
  restOfSeason,
}: {
  sport: string
  position: string | null
  stats: SectionState<SeasonRow[]>
  baseline: SectionState<{ pointsPerGame: number; season: number }> | undefined
  restOfSeason: SectionState<RestOfSeason> | undefined
}) {
  const { language } = useOptionalLanguage()
  const m = useMessages(playerFinderMessages)
  const parts = useMessages(corePartsMessages)
  const t = finderCopy(language)
  const labels = messagesFor(playerPageMessages, language)
  const row = stats.available ? stats.data[0] : undefined
  const lines = row ? seasonLines(sport, position, row.stats) : []
  const projected = baseline?.available ? baseline.data : null
  const rest = restOfSeason?.available ? restOfSeason.data : null
  if (lines.length === 0 && !projected) return null

  return (
    <section
      className={`af-pf-block af-pf-season-card${lines.length === 0 ? ' af-pf-m-only' : ''}`}
      aria-labelledby="af-pf-line-h"
      data-testid="pf-season-line"
    >
      {row && lines.length > 0 ? (
        <h3 className="af-label" id="af-pf-line-h">
          {m.seasonOf(seasonName(sport, row.season))}
        </h3>
      ) : null}
      {lines.length > 0 ? (
        <dl className="af-pf-season-stats-row af-pf-line-stats">
          {lines.map((l) => (
            <div key={l.label}>
              <dt className="af-label">{labels[l.label] as string}</dt>
              <dd className="af-num">{l.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {projected ? (
        <div className="af-pf-m-only af-pf-line-proj">
          <h3 className="af-label" id={lines.length > 0 ? undefined : 'af-pf-line-h'}>
            {t.afBaselineLabel}
            <InfoTip label={parts.topicMeans(t.afBaselineLabel)} title={t.afBaselineLabel}>
              <span className="af-info-para">{t.afBaselineBody}</span>
              {rest ? <span className="af-info-para">{`${t.restOfSeason}: ${t.restOfSeasonBody}`}</span> : null}
            </InfoTip>
          </h3>
          <dl className="af-pf-season-stats-row">
            <div>
              <dt className="af-label">{t.perGame}</dt>
              <dd className="af-num">{projected.pointsPerGame.toFixed(1)}</dd>
            </div>
            {rest ? (
              <div>
                <dt className="af-label">{t.restOfSeason}</dt>
                <dd className="af-num">{rest.points.toLocaleString('en-US')}</dd>
                <dd className="af-pf-line-note">{t.restOfSeasonHelp(rest.games)}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : null}
    </section>
  )
}
