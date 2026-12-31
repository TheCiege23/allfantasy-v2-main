import 'server-only'

import { playsByDate } from '@/lib/af-projections/dateSports'
import { findAfProjectionsByName } from '@/lib/af-projections/readAfProjections'
import { prisma } from '@/lib/prisma'
import { normalizePlayerName } from '@/lib/player-identity/playerIdentityResolution'
import { isSupportedSport } from '@/lib/sport-scope'
import { afEngineForLeague, latestProjectionWeek, lookupAfEngineProjections, lookupProjections } from '@/lib/core-app/playerProjections'
import { computeLeagueProjectedPoints, extractScoringSettings } from '@/lib/projections/leagueScoring'
import { hasIdpScoring, isIdpPosition } from '@/lib/core-app/scoringNotes'

/**
 * What one player is projected for, for the model to read. Phase 7.2.
 *
 * ── 🛑 TWO UNITS, AND THE MODEL WILL CONFLATE THEM UNLESS STOPPED ──────────────────────────
 * `perGame` is points per game; `restOfSeason` is a season total. A model handed "14.2" and
 * "198.8" with no labels will happily average them, compare them, or quote the season figure as a
 * weekly one. Confusing the two understates a player by roughly the weeks remaining — the 17×
 * error this entire audit began with — so the block names both units in words, every time, and
 * says outright which question each answers.
 *
 * ── 🛑 A MISSING REST-OF-SEASON IS SAID IN WORDS, NEVER OMITTED ────────────────────────────
 * Leaving the line out invites the model to fill the gap; printing `0` states that the player
 * will score nothing. Both are worse than saying we have not computed it.
 *
 * ── TAKES A NAME, NEVER A MODEL-SUPPLIED ID ───────────────────────────────────────────────
 * The stored AF baseline is shared. When the verified conversation context carries a league,
 * this tool also re-scores the provider component line under that league's imported rules.
 */

/**
 * ⚠ THE REFUSAL FORBIDS THE PARAPHRASE, exactly as `playerValueTool` does. The failure it guards
 * is measured: with no league selected, a tool result was rewritten into "No last-season records
 * are stored for the KBFL league" — turning "I could not look" into a claim about the user's data.
 * Here that rewrite would be "AllFantasy does not project Player X", which is a statement about
 * our coverage produced by a lookup that found no ROW.
 */
function notFound(asked: string, sport: string): string {
  return [
    `NO ALLFANTASY PROJECTION ROW MATCHED "${asked}" in ${sport}.`,
    'This is NOT a finding that the player is unprojectable, inactive, or unknown to AllFantasy,',
    'and you must NOT say any of those. You must NOT substitute a projection from general',
    'knowledge, from another site, or from your own estimate — an invented number is the worst',
    'answer here, because the user cannot tell it apart from a real one.',
    'Say plainly that we have no projection stored for that player, and offer to check the',
    'spelling or try another sport.',
  ].join(' ')
}

/**
 * What a viewer WITHOUT AF Intelligence is told (owner, 2026-11-22: AF projections are AF Pro, AF
 * Commissioner or AF Supreme). The provider / baseline number stays; AF's own engine line, its
 * rest-of-season line, the factors and the reason on file go, and the model is told not to make one up.
 */
export const AF_PROJECTION_LOCKED_NOTE =
  "AF's own projection (the AllFantasy engine's number and the measured factors behind it) is part of AF Pro, AF Commissioner and AF Supreme, and this user's plan does not include it. Answer with the baseline / provider number above only, labelled as such. Do NOT state, estimate or hint at AF's number. Say in one short line that AF's own projection comes with AF Pro; the app adds the upgrade button itself."

const AF_ONLY_LINE = /^- AF\b|^- AF in |AF's measured factors|^- Reason on file:|^- Confidence:|AF league rank #/

export async function buildPlayerProjectionContext(args: {
  playerName: string
  sport?: string | null
  week?: number | null
  /** Verified session scope from ChimmyToolContext; never accepted from model arguments. */
  leagueId?: string | null
  /** False for a viewer whose plan does not include AF Intelligence. Defaults to true (callers that predate the gate). */
  afIntelligence?: boolean
}): Promise<string> {
  const full = await buildPlayerProjectionContextFull(args)
  if (args.afIntelligence !== false) return full
  const kept = full
    .split('\n')
    .map((line) => line.split(' · ').filter((part) => !AF_ONLY_LINE.test(part.trim())).join(' · '))
    .filter((line) => line.trim() && !AF_ONLY_LINE.test(line.trim()))
  return [...kept, AF_PROJECTION_LOCKED_NOTE].join('\n')
}

async function buildPlayerProjectionContextFull(args: {
  playerName: string
  sport?: string | null
  week?: number | null
  leagueId?: string | null
  afIntelligence?: boolean
}): Promise<string> {
  const asked = args.playerName.trim()
  if (!asked) {
    return 'No player name was given, so nothing was looked up. Ask the user which player they mean.'
  }

  const sportParam = (args.sport ?? 'NFL').trim().toUpperCase()
  const sport = sportParam === 'NCAABB' ? 'NCAAB' : sportParam
  if (!isSupportedSport(sport)) {
    return `"${sport}" is not a sport AllFantasy projects. Say so; do not give a number for it.`
  }

  if (args.leagueId) {
    const { loadLeaguePlayerMetrics } = await import('@/lib/af-projections/leaguePlayerMetrics')
    const metrics = await loadLeaguePlayerMetrics({
      afIntelligence: args.afIntelligence !== false,
      leagueId: args.leagueId,
      week: args.week,
      playerName: asked,
      limit: 10,
    }).catch(() => null)
    if (metrics?.rows.length && (args.sport == null || metrics.sport === sport)) {
      const lines = metrics.rows.map((row) => [
        `${row.playerName} (${row.position}, ${metrics.sport} ${metrics.season})`,
        `AF league rank #${row.rank} overall, #${row.positionRank} at ${row.position}, ranked by projected ${metrics.unit} per game`,
        `${row.perGame.toFixed(2)} ${metrics.unit} per game`,
        row.weeklyUnavailableReason === 'no_nba_roster'
          ? 'Weekly estimate unavailable because this player has no current NBA roster assignment'
          : (() => {
            // Without AF Intelligence the weekly number is the one before AF's factors moved it.
            const weekly = args.afIntelligence === false && row.afFactors?.unadjusted ? row.afFactors.unadjusted.weekly ?? null : row.weekly
            return weekly == null ? 'Weekly estimate unavailable' : `Week ${metrics.week}: ${weekly.toFixed(2)} ${metrics.unit} over ${row.weekGames} scheduled team games`
          })(),
        // The learned factors that moved the weekly number, each measured on past games (`lib/af-projections/factors`).
        row.afFactors?.reasons.length ? `Weekly number adjusted ${row.afFactors.multiplier >= 1 ? 'up' : 'down'} by AF's measured factors: ${row.afFactors.reasons.join('; ')}` : null,
        row.fullSeason == null ? 'Full-season estimate unavailable' : `${row.fullSeason.toFixed(2)} ${metrics.unit} over the full season using ${row.fullSeasonBasis === 'standard_season' ? 'the standard season length' : 'stored fixtures'}`,
        row.restOfSeason == null ? 'Rest-of-season estimate unavailable' : `Rest-of-season estimate: ${row.restOfSeason.toFixed(2)} ${metrics.unit}`,
        row.tradeValue == null ? null : `AF trade value of ${row.tradeValue.toFixed(2)} ${row.tradeValueUnit}`,
        row.dynastyTradeValue == null ? null : `AF dynasty trade value of ${row.dynastyTradeValue.toFixed(2)} ${row.tradeValueUnit}`,
      ].filter(Boolean).join(' · '))
      if (metrics.rows.length > 1) lines.push('Several players match this name. Ask which player the user meant.')
      return lines.join('\n')
    }
    return 'AF has no matching projection for that player, sport and week in this league.'
  }

  const { rows, season } = await findAfProjectionsByName({
    playerName: asked,
    sport,
    week: args.week ?? null,
  })

  /*
   * ⚠ THREE DISTINCT ABSENCES. "We hold no rows for this sport at all" is a statement about our
   * pipeline; "we hold rows and none is his" is a statement about this player. Collapsing them
   * would let the model report a stalled cron as a fact about somebody's roster — and the cron
   * silently wrote nothing for 13 days while reporting success, so this is not hypothetical.
   */
  if (season == null) {
    return [
      `NO ALLFANTASY ${sport} PROJECTIONS ARE STORED AT ALL, so nothing could be looked up.`,
      'This is NOT a finding about this player. Say we cannot read projections for that sport',
      'right now; do NOT give a number for anyone.',
    ].join(' ')
  }
  if (rows.length === 0) return notFound(asked, sport)

  /*
   * `findAfProjectionsByName` already deduped to one row per player and ordered week-scoped
   * first. More than one row here means two DIFFERENT players share a normalized name — a real
   * case (a father and son differ only by the suffix the normalizer keeps) and one the model must
   * be told about rather than have resolved for it.
   */
  const lines: string[] = []
  if (rows.length > 1) {
    lines.push(
      `⚠ ${rows.length} different players match "${asked}" in ${sport}. They are listed separately below; ask the user which one they mean rather than picking.`,
    )
  }

  for (const r of rows) {
    const when = r.week != null ? `week ${r.week}` : 'season baseline'
    lines.push(
      `${r.playerName} (${r.position}, ${sport} ${season}, ${when}):`,
      /*
       * Named as AllFantasy's own engine ("AF"), because the league lines below can also carry the
       * PROVIDER's number ("API"), and two unlabelled figures get averaged or swapped by the model.
       */
      `- AF (AllFantasy's own projection engine): ${r.afProjection.toFixed(1)} points PER GAME, standard scoring. This is a per-game rate, not a season total.`,
    )

    if (r.rosProjection == null) {
      lines.push(
        playsByDate(sport)
          ? '- Rest-of-season total: NOT COMPUTED for this player. Say so plainly. Do NOT report it as 0, and do NOT multiply the per-game number yourself — the games his club has left are not in this block.'
          : '- Rest-of-season total: NOT COMPUTED for this player. Say so plainly. Do NOT report it as 0, and do NOT multiply the per-game number yourself — the weeks remaining and his bye are not in this block.',
      )
    } else {
      const left = r.rosWeeksRemaining
      if (playsByDate(sport)) {
        // Counted over his club's games. A pitcher or a goalie sits some of them out, and the total already says so.
        const sitsSome = left != null && r.rosProjection < r.afProjection * left * 0.98
        lines.push(
          `- AF: ${r.rosProjection.toFixed(1)} points REST OF SEASON${left != null ? `, over the ${left} game${left === 1 ? '' : 's'} his club has left` : ''}. This is a total, not a per-game number.` +
            (sitsSome ? ' He does not play in all of them, and the total already counts only his usual share.' : ''),
        )
      } else {
        lines.push(
          `- AF: ${r.rosProjection.toFixed(1)} points REST OF SEASON${left != null ? `, over ${left} remaining week${left === 1 ? '' : 's'}` : ''}. This is a total, not a weekly number.`,
        )
      }
    }

    lines.push(`- Confidence: ${r.confidenceLevel}.`)

    /*
     * The derivation, so the number can be argued with.
     *
     * 🛑 THE "NOT CONSIDERED" BRANCH IS FIRST BECAUSE IT IS THE COMMON ONE AND IT USED TO LIE.
     * This block previously read a `weatherAdjustment` of 0 as "considered, no change" and told the
     * user, in those words, that weather had been looked at. Nothing had looked: the scheduled
     * engine writes every row with `weatherAdjustment: 0` and no weather layer, and only the
     * on-demand weather service ever computes one. So Chimmy was asserting a check that had not
     * run — worse than saying nothing, because a manager could act on it.
     *
     * ⚠ `isOutdoorGame` CANNOT STAND IN FOR IT. That column defaults to `true` and is written
     * `false` by one unrelated service, so it means "probably outdoors", never "we have a forecast".
     */
    const w = r.weatherAdjustment
    if (!r.weatherConsidered) {
      lines.push(
        `- Basis: ${r.baselineProjection.toFixed(1)} baseline. No weather adjustment has been applied to this number — not "weather is neutral", but that no forecast was consulted for it.`,
      )
    } else if (Math.abs(w) >= 0.05) {
      lines.push(
        `- Basis: ${r.baselineProjection.toFixed(1)} baseline, ${w > 0 ? '+' : ''}${w.toFixed(1)} from weather.`,
      )
    } else if (r.isOutdoorGame) {
      lines.push(`- Basis: ${r.baselineProjection.toFixed(1)} baseline; weather was considered and moved it by nothing.`)
    } else {
      lines.push(`- Basis: ${r.baselineProjection.toFixed(1)} baseline; indoors, so no weather adjustment applies.`)
    }

    if (r.adjustmentReason) lines.push(`- Reason on file: ${r.adjustmentReason}`)

    if (args.leagueId && sport === 'NFL') {
      try {
        const [league, latest] = await Promise.all([
          prisma.league.findUnique({
            where: { id: args.leagueId },
            select: { name: true, settings: true },
          }),
          latestProjectionWeek(),
        ])
        const scoring = extractScoringSettings(league?.settings ?? null)
        const targetWeek = args.week ?? r.week ?? latest?.week ?? null
        const targetSeason = String(r.season || latest?.season || '')

        if (!league || !scoring || targetWeek == null || !targetSeason) {
          lines.push(
            '- League-specific points: NOT COMPUTED because this league’s imported scoring rules or matching weekly component line are unavailable. Do not present the standard number above as this league’s number.',
          )
        } else {
          const candidates = await prisma.fantasyProjection.findMany({
            where: {
              season: targetSeason,
              week: targetWeek,
              source: { not: 'allfantasy' },
            },
            select: { playerId: true, stats: true },
            take: 2500,
          })
          const targetName = normalizePlayerName(r.playerName)
          const candidate = candidates.find((row) => {
            const stats = row.stats && typeof row.stats === 'object' && !Array.isArray(row.stats)
              ? row.stats as Record<string, unknown>
              : null
            return normalizePlayerName(typeof stats?.name === 'string' ? stats.name : '') === targetName
          })
          const projections = candidate
            ? await lookupProjections(
                [candidate.playerId],
                { season: targetSeason, week: targetWeek },
                {
                  scoringSettings: scoring,
                  positionBySleeperId: new Map([[candidate.playerId, r.position]]),
                },
                sport,
              )
            : new Map()
          const componentStats = candidate ? projections.get(candidate.playerId)?.componentStats ?? null : null
          const leaguePoints = componentStats ? computeLeagueProjectedPoints(componentStats, scoring) : null
          if (leaguePoints) {
            const leagueName = league.name ?? 'the selected league'
            /*
             * Named for who made it ("API" until 2026-10-03), so Chimmy says "Sleeper" back to the
             * user. ⚠ A DEFENDER IN AN IDP LEAGUE IS NOT SLEEPER'S: the lookup above passes IDP
             * enrichment, and Sleeper has no defensive line, so his component stats come from
             * AllFantasy's IDP model — and the line says so rather than crediting Sleeper.
             */
            const idpModel = isIdpPosition(r.position) && hasIdpScoring(scoring)
            lines.push(
              idpModel
                ? `- AllFantasy IDP model (Sleeper publishes no defensive projection): ${leaguePoints.points.toFixed(1)} points in ${leagueName} for week ${targetWeek}, scored under that league’s imported IDP rules.`
                : `- Sleeper projection: ${leaguePoints.points.toFixed(1)} points in ${leagueName} for week ${targetWeek}, re-scored from Sleeper's component projection under that league’s imported rules.`,
            )
            /*
             * AllFantasy's own engine for the same week and player, carried into the league's rules by
             * the provider line — the same AF number My Team and the player card show for him. A
             * failed read drops only this line; the provider figure above already stands.
             */
            const engine = await lookupAfEngineProjections([candidate!.playerId], { season: targetSeason, week: targetWeek })
              .catch((): Awaited<ReturnType<typeof lookupAfEngineProjections>> => new Map())
            const afInLeague = afEngineForLeague(
              engine.get(candidate!.playerId),
              projections.get(candidate!.playerId)?.projectedPoints ?? null,
              leaguePoints.points,
              scoring,
            )
            if (afInLeague != null) {
              lines.push(
                `- AF in ${leagueName} for week ${targetWeek}: ${afInLeague.toFixed(1)} points — AllFantasy's own engine under the same rules. Give BOTH numbers when answering about this league, each with its label; do not average them.`,
              )
            }
          } else {
            lines.push(
              `- League-specific points: NOT COMPUTED for ${league.name ?? 'the selected league'} because no matching component projection could be scored. Do not present the standard number above as this league’s number.`,
            )
          }
        }
      } catch {
        lines.push(
          '- League-specific points: could not be read just now. Do not present the standard number above as this league’s number.',
        )
      }
    }
    lines.push(`- Computed ${r.computedAt.toISOString()}.`)
  }

  /*
   * ⚠ STALENESS IS THE MODEL'S PROBLEM TO SURFACE, NOT TO SWALLOW. These rows were 12 days old in
   * production when the audit found the cron had silently stopped, and a confident projection from
   * a fortnight ago is worse than an admitted gap.
   */
  lines.push(
    'If the computed timestamp is more than about a week old, say so alongside the number — a stale projection is still a real one, but the user should know its age.',
  )

  return lines.join('\n')
}
