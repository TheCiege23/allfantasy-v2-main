import Link from 'next/link'
import { Fragment } from 'react'
import { getLevelIcon } from '@/lib/rank/levels'
import {
  RANK_XP_PER_CHAMPIONSHIP,
  RANK_XP_PER_DISTINCT_SEASON,
  RANK_XP_PER_IMPORT_WIN,
  RANK_XP_PER_PLAYOFF_APPEARANCE,
  RANK_XP_LEAGUE_SIZE_MULTIPLIER,
} from '@/lib/rank/rank-xp-constants'
import { IMPROVEMENT_THRESHOLDS, MAX_UNJUSTIFIED_CLIMB } from '@/lib/rankings-engine/anti-gaming'
import { GRADE_SCALE, type RankingsData } from '@/lib/core-app/rankings'
import {
  DEFAULT_MIN_SAMPLE,
  PLAYOFF_PRIOR,
  PLAYOFF_RATIO_SPAN,
  SCORE_WEIGHTS,
  SCORING_COHORT_MIN,
  SCORING_INDEX_CEILING,
  SCORING_INDEX_FLOOR,
  SCORING_PRIOR_GAMES,
  TITLE_PRIOR,
  TITLE_RATIO_SPAN,
  WIN_RATE_CEILING,
  WIN_RATE_FLOOR,
  WIN_RATE_PRIOR_GAMES,
} from '@/lib/core-app/rankingsEngine'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import '@/components/core-app/af-rankings-screen.css'
import { getIntlLocale } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'
import { rankingsFaqMessages } from '@/lib/core-app/messages/rankingsFaq'

/**
 * How ranking works — handoff 14b.
 *
 * ⚠ EVERY CONSTANT ON THIS PAGE IS IMPORTED, NEVER TYPED. Build rule 1 makes
 * this page the single source of truth for the numbers 14a and 13a render, and
 * build rule 3 says the anti-gaming thresholds must stay in sync with the
 * ranking engine. A FAQ that hard-codes "+200" is a FAQ that starts lying the
 * first time someone retunes the weight — so the XP values come from
 * `rank-xp-constants`, the tier table from `RANK_LEVELS`, and the four climb
 * thresholds straight out of `lib/rankings-engine/anti-gaming.ts`.
 *
 * ⚠ THE TIER HIGHLIGHT AND FOOTER CHIP ARE REAL, THE REST IS STATIC. Build rule
 * 4: the current-tier marker reflects the viewing user's actual level even
 * though everything around it is reference content.
 */

/** Tier groups with a one-line description in the catalog (`flavour_1` … `flavour_7`). */
type FlavourGroup = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** The most a tier's sub-line may say: a group the design never described shows none. */
function flavour(group: number, m: typeof rankingsFaqMessages.en): string | null {
  return group >= 1 && group <= 7 ? m[`flavour_${group as FlavourGroup}`] : null
}

/** Colour band for each grade chip — A family good, C warn, D bad. */
function gradeTone(grade: string): string {
  if (grade.startsWith('A')) return 'af-rk-chip--good'
  if (grade.startsWith('C')) return 'af-rk-chip--warn'
  if (grade.startsWith('D')) return 'af-rk-chip--bad'
  return ''
}

export function RankingsFaq({ data, language = 'en' }: { data: RankingsData; language?: string }) {
  const m = messagesFor(rankingsFaqMessages, language)
  const locale = getIntlLocale(language)
  const you = data.you
  const topTier = data.ladder[data.ladder.length - 1]
  const pct = (share: number) => Math.round(share * 100)

  /*
   * The worked example is computed from the constants rather than written out,
   * so the arithmetic in the sentence cannot contradict the chips above it.
   */
  const exWins = 10
  const exTeams = 12
  const exSize = Math.max(0, exTeams - 10) * RANK_XP_LEAGUE_SIZE_MULTIPLIER
  const exBase =
    exWins * RANK_XP_PER_IMPORT_WIN +
    RANK_XP_PER_PLAYOFF_APPEARANCE +
    RANK_XP_PER_DISTINCT_SEASON +
    exSize

  return (
    <div className="af-rk">
      <PageHeader
        className="af-rk-head"
        titleClassName="af-rk-title"
        subClassName="af-rk-sub"
        actionsClassName="af-rk-headact"
        title={m.title}
        sub={m.sub}
        actions={
          <Link className="af-rk-btn" href="/core/rankings">
            {m.back}
          </Link>
        }
      />

      <div className="af-rk-faq">
        {/* 1 — XP formula */}
        <section className="af-rk-card af-rk-card--span">
          <h2 className="af-rk-q">{m.xpQ}</h2>
          <div className="af-rk-chips">
            <span className="af-rk-chip">{m.chipWin(RANK_XP_PER_IMPORT_WIN)}</span>
            <span className="af-rk-chip">{m.chipPlayoff(RANK_XP_PER_PLAYOFF_APPEARANCE)}</span>
            <span className="af-rk-chip af-rk-chip--warn">{m.chipTitle(RANK_XP_PER_CHAMPIONSHIP)}</span>
            <span className="af-rk-chip">{m.chipSeason(RANK_XP_PER_DISTINCT_SEASON)}</span>
            <span className="af-rk-chip">{m.chipSize(RANK_XP_LEAGUE_SIZE_MULTIPLIER)}</span>
          </div>
          <p className="af-rk-a">
            {m.xpA({
              wins: exWins,
              teams: exTeams,
              winXp: exWins * RANK_XP_PER_IMPORT_WIN,
              playoffXp: RANK_XP_PER_PLAYOFF_APPEARANCE,
              seasonXp: RANK_XP_PER_DISTINCT_SEASON,
              sizeXp: exSize,
              total: exBase,
              champion: exBase + RANK_XP_PER_CHAMPIONSHIP,
            })}
          </p>
        </section>

        {/* 1b — the normalised community score */}
        <section className="af-rk-card af-rk-card--span" id="rk-faq-score">
          <h2 className="af-rk-q">{m.scoreQ}</h2>
          <p className="af-rk-a">
            {m.scoreA}
          </p>
          <div className="af-rk-chips" style={{ marginTop: 12 }}>
            <span className="af-rk-chip">{m.weightWin(pct(SCORE_WEIGHTS.winRate))}</span>
            <span className="af-rk-chip">{m.weightScoring(pct(SCORE_WEIGHTS.scoring))}</span>
            <span className="af-rk-chip af-rk-chip--warn">{m.weightTitles(pct(SCORE_WEIGHTS.titles))}</span>
            <span className="af-rk-chip af-rk-chip--good">{m.weightPlayoffs(pct(SCORE_WEIGHTS.playoffs))}</span>
          </div>
          <ul className="af-rk-method">
            <li>
              <b>{m.winHead}</b>
              {m.winText(WIN_RATE_PRIOR_GAMES, pct(WIN_RATE_FLOOR), pct(WIN_RATE_CEILING))}
            </li>
            <li>
              <b>{m.scoringHead}</b>
              {m.scoringText(SCORING_COHORT_MIN, SCORING_PRIOR_GAMES, SCORING_INDEX_FLOOR, SCORING_INDEX_CEILING)}
            </li>
            <li>
              <b>{m.titlesHead}</b>
              {m.titlesText(TITLE_RATIO_SPAN, TITLE_PRIOR)}
            </li>
            <li>
              <b>{m.playoffsHead}</b>
              {m.playoffsText(PLAYOFF_RATIO_SPAN, PLAYOFF_PRIOR)}
            </li>
          </ul>
          <p className="af-rk-note">
            {m.scoreNote}
          </p>
        </section>

        {/* 2 — the seven tiers */}
        <section className="af-rk-card af-rk-card--span">
          <h2 className="af-rk-q">
            {m.tiersQ}
            <span style={{ fontWeight: 400, fontSize: 12.5, color: 'var(--faint)' }}>
              {m.tiersNote}
            </span>
          </h2>
          <div className="af-rk-tiergrid">
            {data.ladder.map((t) => (
              <div
                key={t.group}
                className={`af-rk-tiercell${t.isCurrent ? ' af-rk-tiercell--current' : ''}`}
              >
                <span className="ic" aria-hidden="true">
                  {getLevelIcon(t.group)}
                </span>
                <b>{t.tier}</b>
                <span>{m.levels(t.firstLevel, t.lastLevel)}</span>
                <span
                  style={{
                    color: t.isCurrent ? 'var(--accent)' : 'var(--text)',
                    fontSize: 13,
                    margin: '6px 0 5px',
                  }}
                >
                  {t.minXp.toLocaleString(locale)}
                </span>
                <span style={{ fontFamily: 'inherit', fontWeight: 400, fontSize: 11 }}>
                  {flavour(t.group, m)}
                </span>
              </div>
            ))}
          </div>

          {/* Build rule 4: this chip is the viewer's real position. */}
          <p className="af-rk-note" style={{ marginTop: 14 }}>
            {you
              ? m.youAt(you.level, you.totalLevels, you.levelName) +
                (you.xpToNext != null && you.nextLevelName ? m.youNext(you.nextLevelName, you.xp + you.xpToNext, you.xpToNext) : m.youTop)
              : data.signedIn
                ? m.youUnranked
                : m.youOut}
          </p>
        </section>

        {/* 3 — how you gain */}
        <section className="af-rk-card af-rk-card--good">
          <h2 className="af-rk-q" style={{ color: 'var(--good)' }}>
            {m.gainQ}
          </h2>
          <ul className="af-rk-list">
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                🏆
              </span>
              <b>{m.gainTitle}</b>
              <span>+{RANK_XP_PER_CHAMPIONSHIP}</span>
            </li>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                ⭐
              </span>
              <b>{m.gainPlayoffs}</b>
              <span>+{RANK_XP_PER_PLAYOFF_APPEARANCE}</span>
            </li>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                ▶️
              </span>
              <b>{m.gainWin}</b>
              <span>+{RANK_XP_PER_IMPORT_WIN}</span>
            </li>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                📋
              </span>
              <b>{m.gainSeason}</b>
              <span>+{RANK_XP_PER_DISTINCT_SEASON}</span>
            </li>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                🛡️
              </span>
              <b>{m.gainDeep}</b>
              <span>{m.gainDeepXp(RANK_XP_LEAGUE_SIZE_MULTIPLIER)}</span>
            </li>
          </ul>
        </section>

        {/* 4 — how you lose */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.loseQ}</h2>
          <p className="af-rk-a">
            {m.loseA}
          </p>
          <ul className="af-rk-list" style={{ marginTop: 12 }}>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                ↓
              </span>
              <b style={{ fontWeight: 400, fontSize: 12.5, color: 'var(--text2)' }}>
                {m.lose1}
              </b>
            </li>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                ↓
              </span>
              <b style={{ fontWeight: 400, fontSize: 12.5, color: 'var(--text2)' }}>
                {m.lose2}
              </b>
            </li>
            <li className="af-rk-li">
              <span className="ic" aria-hidden="true">
                ↓
              </span>
              <b style={{ fontWeight: 400, fontSize: 12.5, color: 'var(--text2)' }}>
                {m.lose3}
              </b>
            </li>
          </ul>
          <p className="af-rk-note">{m.loseNote}</p>
        </section>

        {/* 5 — losses */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.lossesQ}</h2>
          <p className="af-rk-a">
            {m.lossesA}
          </p>
        </section>

        {/* 6 — imported history */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.historyQ}</h2>
          <p className="af-rk-a">
            {m.historyA}
          </p>
        </section>

        {/* 7 — levels and tiers */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.ladderQ}</h2>
          <p className="af-rk-a">
            {m.ladderA({
              levels: data.ladder.reduce((n, t) => n + (t.lastLevel - t.firstLevel + 1), 0),
              tiers: data.ladder.length,
              names: data.ladder.map((t) => t.tier).join(', '),
              top: topTier.firstLevel,
              topXp: topTier.minXp,
            })}
          </p>
        </section>

        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.difficultyQ}</h2>
          <p className="af-rk-a">
            {m.difficultyA1}
          </p>
          <p className="af-rk-a">
            {m.difficultyA2}
          </p>
        </section>

        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.joinQ}</h2>
          <p className="af-rk-a">
            {m.joinA}
          </p>
        </section>

        {/* 8 — score glossary */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.glossaryQ}</h2>
          <p className="af-rk-a">
            {(
              [
                [m.glossRank, m.glossRankText],
                [m.glossScore, m.glossScoreText],
                [m.glossPrestige, m.glossPrestigeText],
                [m.glossLegacy, m.glossLegacyText],
              ] as const
            ).map(([term, text]) => (
              <Fragment key={term}>
                <b style={{ color: 'var(--text)' }}>{term}</b>
                {text}
              </Fragment>
            ))}
          </p>
          <p className="af-rk-note">
            {m.glossNote}
          </p>
        </section>

        {/* 9 — grade scale */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.gradesQ}</h2>
          <div className="af-rk-chips">
            {GRADE_SCALE.map((g) => (
              <span key={g.grade} className={`af-rk-chip ${gradeTone(g.grade)}`}>
                {g.grade} {g.min === 0 ? m.below : g.min}
              </span>
            ))}
          </div>
          <p className="af-rk-note" style={{ marginTop: 0 }}>
            {m.gradesNote}
          </p>
        </section>

        {/* 10 — win % eligibility */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.boardsQ}</h2>
          <p className="af-rk-a">
            {m.boardsA(DEFAULT_MIN_SAMPLE)}
          </p>
        </section>

        {/* 11 — most active */}
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.activeQ}</h2>
          <p className="af-rk-a">
            {m.activeA}
          </p>
          {/*
            ⚠ SAYING SO HERE IS THE POINT OF THE PAGE. The weights are the design's
            and they are what the board would use — but the per-manager counts
            behind them are not being recorded, so the board renders empty on 14a.
            A FAQ that described a live feature would be the misleading half.
          */}
          <p className="af-rk-note af-rk-note--warn">
            {m.activeNote}
          </p>
        </section>

        {/* 12 — anti-gaming */}
        <section className="af-rk-card af-rk-card--span af-rk-card--warn">
          <h2 className="af-rk-q">{m.gamedQ}</h2>
          <p className="af-rk-a">
            {m.gamedA(MAX_UNJUSTIFIED_CLIMB)}
          </p>
          <div className="af-rk-thresholds">
            <div className="af-rk-tiercell" style={{ textAlign: 'left' }}>
              <span style={{ fontSize: 11, letterSpacing: '0.12em', color: 'var(--faint)' }}>
                {m.gamedStarter}
              </span>
              <b style={{ fontSize: 18, marginTop: 6 }} className="af-rk-mono">
                +{IMPROVEMENT_THRESHOLDS.starter_value_percentile}
              </b>
            </div>
            <div className="af-rk-tiercell" style={{ textAlign: 'left' }}>
              <span style={{ fontSize: 11, letterSpacing: '0.12em', color: 'var(--faint)' }}>
                {m.gamedWins}
              </span>
              <b style={{ fontSize: 18, marginTop: 6 }} className="af-rk-mono">
                +{IMPROVEMENT_THRESHOLDS.expected_wins}
              </b>
            </div>
            <div className="af-rk-tiercell" style={{ textAlign: 'left' }}>
              <span style={{ fontSize: 11, letterSpacing: '0.12em', color: 'var(--faint)' }}>
                {m.gamedInjury}
              </span>
              <b style={{ fontSize: 18, marginTop: 6 }} className="af-rk-mono">
                +{IMPROVEMENT_THRESHOLDS.injury_delta}
              </b>
            </div>
            <div className="af-rk-tiercell" style={{ textAlign: 'left' }}>
              <span style={{ fontSize: 11, letterSpacing: '0.12em', color: 'var(--faint)' }}>
                {m.gamedTrade}
              </span>
              <b style={{ fontSize: 18, marginTop: 6 }} className="af-rk-mono">
                +{IMPROVEMENT_THRESHOLDS.trade_efficiency}
              </b>
            </div>
          </div>
        </section>

        {/* 13 — footer */}
        <section className="af-rk-card af-rk-card--span">
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <p className="af-rk-a" style={{ flex: 1, minWidth: 260 }}>
              {m.foot}
            </p>
            <Link className="af-rk-btn af-rk-btn--primary" href="/core/rankings?view=compare">
              {m.footLink}
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}
