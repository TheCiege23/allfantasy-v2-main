'use client'

import { LeagueProgress, ProgressPill, useLeagueProgress } from '@/components/core-app/LeagueProgress'
import Link from 'next/link'
import { CoreNavIcon } from '../CoreNavIcon'
import { PlayoffBracketLabel, PlayoffBrackets, PlayoffPositionLabel, PlayoffPositions } from '../PlayoffPositionLabel'
import { directoryPosition } from '@/lib/core-app/playoffFilter'
import { LeagueAttention } from '../LeagueAttention'
import { Fragment, useContext } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { CommissionerBadge } from '@/components/core-app/CommissionerBadge'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { formatLabelText } from '@/lib/core-app/dashboard3aCopy'
import { leagueDot, type LeagueDot } from '@/lib/core-app/leagueDot'
import { leagueSportKey, leagueSportLabel } from '@/lib/core-app/leagueSports'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { myLeaguesGuideMessages } from '@/lib/core-app/messages/myLeaguesGuide'
import { parseReason, type GuideReason } from '@/lib/core-app/myLeaguesGuide'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { leagueEntryHref } from '@/lib/league/leagueEntryHref'
import type { MyLeaguesLeague } from '@/lib/core-app/myLeagues'
import '@/components/core-app/home/af-home-glance.css'
import '@/components/core-app/af-my-leagues-rows.css'

/**
 * One league on /leagues as a row (owner, 2026-12-03 — "the same rows and dots" as the home): crest
 * with its one dot, name and C badge, "sport · platform · format", ONE status line, the score or a ›.
 * The whole row is the link — no separate button to find.
 *
 * Built on the home's row styles (af-home-glance.css), so the two pages read as one product. The
 * class names the older tests and anchors key on (`af-ml-card-name`, `af-ml-reason`, `af-ml-note`,
 * `af-ml-sport`) are kept on the matching parts.
 */

const DOT_TONE: Record<LeagueDot, 'bad' | 'warn' | 'info'> = { red: 'bad', amber: 'warn', cyan: 'info' }

export function MyLeaguesRow({ league, exile = false }: { league: MyLeaguesLeague; exile?: boolean }) {
  const g = useMessages(myLeaguesGuideMessages)
  const h = useMessages(homeGlanceMessages)
  const { language } = useOptionalLanguage()
  const dot = leagueDot(league)
  const name = exile ? coreUiCopy('Exile Island', language) : league.hub?.name ?? league.name
  const href = league.hub?.href ?? (isNativePlatform(league.platform) ? leagueEntryHref(league) : league.href)
  const id = encodeURIComponent(league.id)
  const resolved = useLeagueProgress(league.hub ? undefined : league.id)
  // A week badge belongs beside the name but does not replace standings or a bracket label.
  const result = resolved?.state === 'active' && resolved.label.startsWith('Week ') ? undefined : resolved
  const preDraft = resolved?.label === 'Pre-Draft'
  const compact = preDraft || result && ['bye', 'out', 'won', 'advanced'].includes(result.state)
  const bracket = useContext(PlayoffBrackets)[league.id]
  const position = directoryPosition(league, useContext(PlayoffPositions)[league.id])
  const signals = useContext(LeagueAttention).get(league.id)
  const offer = signals?.includes('offer')
  const issue = parseReason(league.reason)?.key
  const lineupIssue = issue === 'startersOut' || issue === 'startersQuestionable' || issue === 'lineupUnchecked'
  const reason = preDraft && lineupIssue ? null : reasonText(parseReason(league.reason), g)
  const lineup = !preDraft && (signals?.includes('lineup') || lineupIssue)
  const mu = league.matchup
  // A head-to-head score sits on the right, as on the home. Anything else about the week is a note.
  const score = compact ? null :
    mu && mu.scored && !mu.unpaired
      ? { you: mu.yourScore, opponent: mu.opponentScore, opponentName: mu.opponent?.trim() || '—' }
      : mu
        ? null
        : league.score ?? null
  const note = compact || league.tier === 'predraft' || score ? null : mu ? matchupText(mu, g) : league.matchupNote ?? null
  const meta = [
    { key: 'sport', text: leagueSportLabel(leagueSportKey(league.sport), { short: true }), className: 'af-ml-sport' },
    { key: 'platform', text: league.hub ? g.hubMeta(league.hub.members.length) : platformLabel(league.platform) },
    { key: 'format', text: league.formatLabel ? formatLabelText(league.formatLabel, language) : null },
    // Public or private for a league made here; nothing for one on another platform.
    { key: 'audience', text: league.audience ? (league.audience === 'public' ? g.publicLeague : g.privateLeague) : null },
  ].filter((part) => part.text)

  return (
    <>
      <Link
        href={href}
        className="af-hgl-row af-mlr"
        data-league-id={league.id}
        data-dot={dot ?? undefined}
        aria-label={exile ? `${name} · ${league.name}` : undefined}
      >
        <span className="af-mlr-crest" aria-hidden="true">
          <span className="af-hgl-mark">
            <LeagueMark src={league.imageUrl} letter={Array.from(league.name.trim() || 'L')[0]!} className="af-hgl-mark-img" />
          </span>
          {dot ? <span className="af-mlr-dot" data-dot={dot} data-testid="ml-league-dot" /> : null}
        </span>
        <span className="af-hgl-body">
          <b>
            {/* The name gives way, never the badge: a long name ends in "…" and the C stays on screen. */}
            <span className="af-hgl-name af-ml-card-name" title={league.name}>{name}</span>
          <ProgressPill value={resolved} />
            {league.isCommissioner ? <CommissionerBadge /> : null}
          </b>
          <em>
            {meta.map((part, i) => (
              <Fragment key={part.key}>
                {i > 0 ? ' · ' : null}
                {part.key === 'audience' ? (
                  <span data-audience={league.audience ?? undefined} data-testid="ml-league-audience">{part.text}</span>
                ) : (
                  <span className={part.className}>{part.text}</span>
                )}
              </Fragment>
            ))}
          </em>
          {result ? null : !exile && bracket ? <PlayoffBracketLabel status={bracket} /> : position && !exile ? <PlayoffPositionLabel position={position} /> : null}
          {reason || league.standing || league.health ? (
            <span className="af-hgl-reasons">
              {reason ? (
                <span className="af-hgl-reason af-ml-reason" data-tone={dot ? DOT_TONE[dot] : 'muted'}>
                  {reason}
                </span>
              ) : null}
              {/* In or out, on every group: the first thing a manager scans for. */}
              {!result && league.standing ? (
                <span className="af-hgl-reason" data-tone={league.standing.tone === 'warn' ? 'warn' : league.standing.tone === 'good' ? 'good' : 'muted'} data-testid="ml-league-standing">
                  {league.viewerPlayoffOdds != null && !league.survival?.guillotine && !league.survival?.eliminated
                    ? coreUiCopy('Playoff odds', language) + ' · ' + Math.round(league.viewerPlayoffOdds) + '%'
                    : league.standing.label}
                </span>
              ) : null}
              {/*
                League health, for a league you run (2026-12-02, #4523): the meter's latest weekly score.
                It was its own link to the hub on the old card; the row is now one link, so it is a status
                pill like the others and the row opens the league.
              */}
              {league.health ? (
                <span className="af-hgl-reason" data-tone={league.health.tone === 'bad' ? undefined : league.health.tone} data-testid="ml-league-health">
                  {coreUiCopy('League health', language)} {league.health.score}
                  {league.health.change ? ` ${league.health.change > 0 ? `↑${league.health.change}` : `↓${-league.health.change}`}` : null}
                </span>
              ) : null}
            </span>
          ) : null}
          {note ? <small className="af-mlr-note af-ml-note">{note}</small> : null}
        </span>
        {score ? (
          <span className="af-hgl-score" data-winning={score.you >= score.opponent ? 'true' : 'false'}>
            <strong>
              {score.you.toFixed(1)}–{score.opponent.toFixed(1)}
            </strong>
            <small>{h.vs(score.opponentName)}</small>
          </span>
        ) : (
          <span className="af-hgl-arrow" aria-hidden="true">›</span>
        )}
      </Link>
      {!league.hub && (
        <nav className="af-league-actions" aria-label={g.actions(league.name)}>
          {offer && (
            <Link href={'/core/trades?league=' + id + '&review=offer'} prefetch={false} data-priority>
              <CoreNavIcon navKey="trades" size={16} />{g.offers}
            </Link>
          )}
          {(lineup || (!preDraft && !offer && league.tier !== 'predraft' && league.priority !== 'draft')) && (
            <Link href={'/core/my-team?league=' + id + (lineup ? '&review=lineup' : '')}
              prefetch={false} data-priority={lineup || undefined}>
              <CoreNavIcon navKey="my-team" size={16} />
              {lineup ? g.checkTeam : g.openTeam}
            </Link>
          )}
          <Link href={'/core/players?league=' + id} prefetch={false}>
            <CoreNavIcon navKey="players" size={16} />{g.players}
          </Link>
          {league.isCommissioner && (
            <Link href={'/core/commissioner?league=' + id} prefetch={false} data-manage>
              <CoreNavIcon navKey="commissioner" size={16} />{g.manage}
            </Link>
          )}
        </nav>
      )}
      {league.hub ? (
        <div className="af-ml-hub-members af-mlr-hub">
          {league.hub.members.map((member) => (
            <Link key={member.id} href={member.href}>
              <span>{member.name}</span><LeagueProgress id={member.id} />
              <small>{platformLabel(member.platform)} ↗</small>
            </Link>
          ))}
        </div>
      ) : null}
    </>
  )
}

type GuideCopy = (typeof myLeaguesGuideMessages)['en']

/** A row's reason in plain words — "1 starter questionable", not "1 STARTER FLAGGED". */
export function reasonText(r: GuideReason | null, g: GuideCopy): string | null {
  if (!r) return null
  switch (r.key) {
    case 'startersOut': return g.startersOut(r.n)
    case 'startersQuestionable': return g.startersQuestionable(r.n)
    case 'playersHurt': return g.playersHurt(r.n)
    case 'drafting': return g.drafting
    case 'preDraft': return g.preDraft
    case 'lineupUnchecked': return g.lineupUnchecked
    case 'bestBallGap': return g.bestBallGap
    default: return r.label
  }
}

/** "Week 10 · 20.3–18.1 vs Wounded Warriors", "Week 10 vs Hustead", or "Week 10 · 0.0 points" with no pairing. */
export function matchupText(mu: NonNullable<MyLeaguesLeague['matchup']>, g: GuideCopy): string {
  if (mu.unpaired) return mu.scored ? g.weekPoints(mu.week, mu.yourScore.toFixed(1)) : g.weekOnly(mu.week)
  const opponent = mu.opponent?.trim() || '—'
  return mu.scored
    ? g.weekScore(mu.week, mu.yourScore.toFixed(1), mu.opponentScore.toFixed(1), opponent)
    : g.weekVs(mu.week, opponent)
}
