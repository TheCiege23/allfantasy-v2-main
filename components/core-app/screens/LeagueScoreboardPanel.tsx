'use client'

import { TopicTip } from '@/components/core-app/TopicTip'
import type { LeagueScoreboard, ScoreboardTeam } from '@/lib/core-app/leagueScoreboard'
import { rosterLabel } from '@/lib/core-app/managerName'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { messagesFor } from '@/lib/i18n/messages'
import { corePartsMessages } from '@/lib/core-app/messages/coreParts'

/**
 * Every game in the league this week.
 *
 * ⚠ THE PANEL SHOWED ONE MATCHUP — THE VIEWER'S — on a screen whose whole
 * subject is the league. The other five games were invisible, so you could not
 * see who was getting blown out, who was in a shootout, or whether next week's
 * opponent was in trouble.
 *
 * ⚠ AND WHEN THE WEEK IS UNPLAYED, EVERY NUMBER HERE IS A PROJECTION. It has to
 * say so, loudly and once at the top rather than in a footnote per row. A
 * projected scoreboard that reads like a live one is worse than no scoreboard:
 * it invites someone to celebrate or panic over a game nobody has played.
 */

function Side({
  team,
  unplayed,
  side,
  winPct,
}: {
  team: ScoreboardTeam
  unplayed: boolean
  /** Which half of the fixture this is. Cosmetic, and useful. */
  side: 'home' | 'away'
  /** This side's chance of winning, 0–100, or null while unmeasurable. */
  winPct: number | null
}) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const value = team.points ?? team.projected
  const partial = unplayed && team.projected != null && team.projectedFrom < team.starterCount

  return (
    <div className="af-sb-side" data-you={team.isYou} data-side={side}>
      {/*
        Home and away carry no scoring meaning in fantasy, but they give the eye
        a fixed anchor per row — the same team is always on the same line —
        which is most of what makes a scoreboard scannable.
      */}
      {/* 2026-11-13: the H / A letters read as a code to decode; the column keeps its slot so rows still line up. */}
      <span className="af-sb-ha" aria-hidden />
      {team.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="af-sb-av" src={team.avatarUrl} alt="" width={24} height={24} />
      ) : (
        <span className="af-sb-av af-sb-av--none" aria-hidden>
          {(team.teamName ?? team.managerName ?? '?').charAt(0)}
        </span>
      )}
      <span className="af-sb-name">
        {rosterLabel([team.teamName, team.managerName], team.rosterId)}
      </span>
      <span className="af-sb-pts af-num" data-projected={unplayed}>
        {value != null ? value.toFixed(1) : '—'}
        {/* AllFantasy's own engine, under the provider total, while the week is unplayed. */}
        {/* Only when it says something the number above does not: the same total printed twice read as a mistake. */}
        {unplayed && team.afProjected != null && value?.toFixed(1) !== team.afProjected.toFixed(1) ? (
          <span className="af-sb-af" title={copy("AllFantasy engine projection, under this league's scoring")}>
            AF {team.afProjected.toFixed(1)}
          </span>
        ) : null}
      </span>
      {/*
        Coverage travels with the number it qualifies. A total built from five
        of nine starters reads low, and next to a complete one it looks like a
        gap between teams rather than a gap in our data.
      */}
      {partial ? (
        <span className="af-sb-cov" title={copy('Projected from only part of this lineup')}>
          {team.projectedFrom}/{team.starterCount}
        </span>
      ) : (
        <span className="af-sb-cov" aria-hidden />
      )}
      {/*
        Only the favourite's chance is printed (2026-11-23, "crowded"): the other side's is the
        remainder, and printing both put two percentages on every row and squeezed every team name.
        A dead heat (50/50) shows on both, since neither is the favourite.
      */}
      {winPct != null && winPct >= 50 ? (
        <span
          className="af-sb-win af-num"
          data-fav={winPct >= 50}
          title={copy('Chance of winning, from both projected totals and the spread of a real fantasy week')}
        >
          {winPct}%
        </span>
      ) : (
        <span className="af-sb-win af-sb-win--none" aria-hidden />
      )}
    </div>
  )
}

export function LeagueScoreboardPanel({
  board,
  winProbability,
  foldOthers = false,
}: {
  board: LeagueScoreboard
  /**
   * The engine's read on YOUR game, when it produced one.
   *
   * ⚠ IT ARRIVES FROM THE PANEL THAT USED TO SIT BELOW THIS ONE. That panel
   * printed the same matchup a second time and was deleted; this was the only
   * thing on it the scoreboard did not already say, so it moved rather than
   * going with it. Null when both lineups could not be priced — a probability
   * built on a half-priced lineup is a number about our coverage, not about
   * the game.
   */
  winProbability?: { pWin: number; confidence: string } | null
  /**
   * League home only (2026-11-24, the simplify pass): your game shows, the rest of the league sits in
   * one closed row under it. Six games were ~650px on a phone, most of a screen the headline had
   * already summed up. The schedule's whole subject is every game, so it leaves this off.
   */
  foldOthers?: boolean
}) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const row = (g: LeagueScoreboard['games'][number]) => {
    const yours = g.teams.some((t) => t.isYou)
    return (
    <li key={g.matchupId ?? 'x'} className="af-sb-game" data-yours={yours}>
      <div className="af-sb-teams">
        {g.teams.map((t, i) => (
          <Side
            key={t.rosterId}
            team={t}
            unplayed={g.unplayed}
            side={i === 0 ? 'home' : 'away'}
            winPct={
              /*
               * YOUR game uses the matchup engine's chance — the one the headline says ("54% to
               * win") — never the board's own. Both used to show on your row, 64% beside your name
               * and 54% at the end: two models, two answers, one game (found 2026-11-23).
               */
              yours && winProbability
                ? Math.round((t.isYou ? winProbability.pWin : 1 - winProbability.pWin) * 100)
                : g.winProbability == null
                  ? null
                  : // The stored probability is the FIRST team's, so the
                    // second side is its complement.
                    Math.round((i === 0 ? g.winProbability : 1 - g.winProbability) * 100)
            }
          />
        ))}
      </div>
      {/* Your chance is on your team's line now (above), so this column is the lead for every game. */}
      {g.margin != null ? (
        <span className="af-sb-margin af-num">
          {/* A 0–0 game has not started; "level" read as a result. A real tie says so. */}
          {g.margin === 0
            ? copy(g.teams.every((t) => (t.points ?? 0) === 0) ? 'Not started' : 'Tied')
            : g.margin.toFixed(1)}
        </span>
      ) : null}
    </li>
    )
  }
  const mine = board.games.filter((g) => g.teams.some((t) => t.isYou))
  const others = board.games.filter((g) => !g.teams.some((t) => t.isYou))
  const fold = foldOthers && mine.length > 0 && others.length > 0
  return (
    <div className="af-sb">
      <div className="af-sb-head">
        <span className="af-label">
          {copy('Week')} {board.week} · {board.games.length} {copy(board.games.length === 1 ? 'game' : 'games')}{' '}
          <TopicTip topic="scoreboardWinChance" />
        </span>
        {/*
          ⚠ "UNDER YOUR LEAGUE'S SCORING" IS A CLAIM, and it was printed over totals that were
          partly standard PPR. Totals are now league-scored or absent; when absent, the header
          says why instead of vouching for numbers that are not there.
        */}
        {board.allUnplayed ? (
          <span className="af-sb-proj-flag">
            {board.unpricedReason
              ? messagesFor(corePartsMessages, language).scoreboardUnpriced(board.unpricedReason)
              : copy('Nothing scored yet — these are projections, under your league’s scoring')}
          </span>
        ) : null}
      </div>

      {/*
        ⚠ NOTHING ON THIS PANEL WAS LABELLED. Four numbers per row — score,
        coverage, win chance, margin — and no header saying which was which.
        A column of figures with no heading is a puzzle, not information.
      */}
      <div className="af-sb-cols" aria-hidden>
        <span />
        <span />
        {/* Plain words (2026-11-13): PROJ / FROM / MARGIN were codes. The coverage column explains itself on hover. */}
        <span className="af-label">{copy(board.allUnplayed ? 'Projected' : 'Points')}</span>
        <span className="af-label" />
        <span className="af-label">{copy('WIN')}</span>
        <span className="af-label">{copy('Lead')}</span>
      </div>

      {fold ? (
        <>
          <ul className="af-sb-list">{mine.map(row)}</ul>
          <details className="af-sb-more" data-testid="scoreboard-other-games">
            <summary>{messagesFor(corePartsMessages, language).otherGames(others.length)}</summary>
            <ul className="af-sb-list">{others.map(row)}</ul>
          </details>
        </>
      ) : (
        <ul className="af-sb-list">{board.games.map(row)}</ul>
      )}

      {/*
        Teams the league recorded without pairing them into a game. Common
        before a season starts. Dropping them silently would lose half the
        league from a panel that claims to show all of it.
      */}
      {board.unpaired.length > 0 ? (
        <div className="af-sb-unpaired">
          <span className="af-label">{copy(board.games.length > 0 ? 'No game this week' : 'Not paired into a game yet')}</span>
          <span className="af-sb-unpaired-who">
            {board.unpaired
              .map((t) => rosterLabel([t.teamName, t.managerName], t.rosterId))
              .join(', ')}
          </span>
        </div>
      ) : null}
    </div>
  )
}

