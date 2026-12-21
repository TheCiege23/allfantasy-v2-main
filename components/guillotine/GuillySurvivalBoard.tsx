'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Axe, ChevronLeft, ChevronRight, Receipt, Skull, Target } from 'lucide-react'
import { formatSpecialtyCountdown } from '@/components/league/specialty/theme'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { fmtPts, type BoardRow, type BoardTier, type ChopReceipt, type ChoppingBlockRow, type SurvivalBoard } from '@/lib/guillotine/survivalBoardModel'
import { guillyHead, guillyMood, guillyRig, type GuillyMood, type GuillyScene } from '@/lib/guillotine/guillyArt'
import { GuillyRig, GuillySceneBox, type GuillyRigState } from './GuillyStage'
import './guilly-survival-board.css'
import { useGuillyT } from './useGuillyT'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

/**
 * The Chop page of a Guilly league (lib/guillotine/survivalBoardModel.ts): you against the whole league,
 * not against one opponent. Every sport; native and imported leagues alike.
 *
 *   1. One number — your gap to the chop line — one clock and one action, in front of the guillotine, with the
 *      team the chop would take right now under the blade.
 *   2. The blade: every team placed on a single score strip, the chop line drawn across it, you ringed. Wide
 *      screens only: on a phone the marks sit on top of each other and the list below says the same thing.
 *   1b. What you need: the points your players left must score to clear the projected chop line, and, in a
 *       daily sport, the rivals near the line with more games left than you (2026-12-02).
 *   1c. A week already chopped: its receipt — the bottom scores, the line, the tiebreak, corrections, when it ran.
 *   2b. The chopping block: the four lowest projected finishers, the lowest LAST (owner, 2026-12-02), queueing
 *       for the blade.
 *   3. The race either side of you: the team you must pass, and the team chasing you.
 *   4. The list: every team alive, in zones, with the chop zone on top or at the bottom as the league
 *      chose (lib/guillotine/chopListOrder.ts). Before anyone scores the zones are the projection's, and say so.
 *   5. The graveyard: who has been chopped, week by week.
 *   6. Under it, `afterGraveyard`: the Ghost league (components/guillotine/GuillotineGhostLeague.tsx).
 */

/** A button under the headline: `href` for a page of its own (a link), `onClick` for a tab of this workspace. */
export type BoardAction = { label: string; primary?: boolean } & ({ onClick: () => void; href?: undefined } | { href: string; onClick?: undefined })

/** Step through the weeks already chopped and back to this week. `weeks` is every week on offer, oldest first. */
export type BoardWeekPicker = { weeks: number[]; selected: number; label: string; onSelect: (week: number) => void }

function oddsBand(pct: number): 'safe' | 'danger' | 'chop_zone' {
  return pct >= 80 ? 'safe' : pct >= 40 ? 'danger' : 'chop_zone'
}

const ZONE_NAME: Record<BoardTier, string> = { safe: 'Safe', danger: 'Danger', chop_zone: 'Chop zone' }

/** "3 to play · proj 98.2" — whichever parts this league can say. */
function rowOutlook(r: BoardRow, t: (english: string) => string): string {
  const parts: string[] = []
  if (r.playersLeft != null) parts.push(t(r.playersLeft === 0 ? 'Done for the week' : `${r.playersLeft} to play`))
  if (r.projectedFinish != null && r.playersLeft !== 0) parts.push(t(`proj ${fmtPts(r.projectedFinish)}`))
  return parts.join(' · ')
}

/** What a row says under its name. The zone is named once, above the zone; the row adds only what is its own. */
function rowNote(b: SurvivalBoard, r: BoardRow): string {
  if (r.immune) return 'Immune this week'
  if (b.scored) {
    if (r.tier === 'chop_zone') return b.final ? 'Chopped' : b.roto ? 'Lowest roto total' : 'Lowest score'
    return b.cutScore != null && r.points != null ? `+${fmtPts(r.points - b.cutScore)} over the line` : ''
  }
  if (b.projected) return ''
  return r.playersLeft != null ? 'No scores yet' : 'Waiting for games'
}

function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/** What the hero shows: the sky for this point of the season, and who is under the blade. */
export function boardScene(b: SurvivalBoard): { scene: GuillyScene; rig: GuillyRigState; underBlade: ChoppingBlockRow | null } {
  if (b.final) return { scene: 'square-night', rig: 'down', underBlade: null }
  const noChop = b.chopCount === 0 || b.notCountingWeek != null
  const underBlade = noChop ? null : b.choppingBlock[b.choppingBlock.length - 1] ?? null
  const rig: GuillyRigState = underBlade ? 'armed' : 'idle'
  if (b.status === 'chopped') return { scene: 'graveyard', rig, underBlade }
  // Nobody has lost their head yet: morning.
  if (noChop || (!b.scored && !b.graveyard.length)) return { scene: 'square-dawn', rig, underBlade }
  return { scene: b.scored ? 'square-night' : 'square-dusk', rig, underBlade }
}

function Head({ sport, mood, className }: { sport: string | null | undefined; mood: GuillyMood; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={guillyHead(sport, mood)} alt="" aria-hidden="true" loading="lazy" />
}

/** "Chop locks in 2d 04:10". Renders nothing time-dependent until mounted, so server and client markup agree. */
function ChopClock({ target, caption }: { target: string | Date; caption?: string | null }) {
  const t = useGuillyT()
  const targetMs = new Date(target).getTime()
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const text = now == null || !Number.isFinite(targetMs) ? '—' : formatSpecialtyCountdown(targetMs - now) ?? '—'
  return (
    <span className="gsb-clock" role="timer" aria-label={`Chop locks in: ${text}`} data-testid="gsb-clock">
      <small>{t('Chop locks in')}</small>
      <b>{text}</b>
      {caption ? <i>{caption}</i> : null}
    </span>
  )
}

function Strip({ board }: { board: SurvivalBoard }) {
  const t = useGuillyT()
  if (!board.scored) return null
  const cutPct = board.bladePct
  return (
    <div className="gsb-strip" data-testid="gsb-strip" aria-hidden="true">
      <div className="gsb-strip-rail">
        {cutPct != null ? <span className="gsb-strip-zone" style={{ width: `${cutPct}%` }} /> : null}
        {cutPct != null ? <span className="gsb-strip-blade" style={{ left: `${cutPct}%` }}><span>{t('Chop line')}</span></span> : null}
        {board.rows.map((r) =>
          r.trackPct == null ? null : (
            <span key={r.rosterId} className="gsb-dot" data-tier={r.tier} data-me={r.isMe || undefined} style={{ left: `${r.trackPct}%` }} title={`${r.name} · ${fmtPts(r.points)}`}>
              {r.isMe ? t('You') : initials(r.name)}
            </span>
          ),
        )}
      </div>
      <div className="gsb-strip-scale"><span>{t('Lowest')}</span><span>{t('Highest')}</span></div>
    </div>
  )
}

/** Today's US Eastern date, 'YYYY-MM-DD'. */
function easternToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/**
 * The bye day (lib/guillotine/byeDay.ts), said on the day: no game counts, bids on the chopped team are open, and
 * when they are settled. Rendered after mount only, so server and client markup agree on "today".
 */
function ByeDayBanner({ byeDay }: { byeDay: SurvivalBoard['byeDay'] }) {
  const t = useGuillyT()
  const { language } = useOptionalLanguage()
  const [today, setToday] = useState<string | null>(null)
  useEffect(() => setToday(easternToday(new Date())), [])
  if (!byeDay || today !== byeDay.date) return null
  const award = new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(byeDay.awardAt))
  return (
    <section className="gsb-bye" data-testid="gsb-bye-day" aria-label={t('Bye day')}>
      <span className="gsb-bye-tag">{t('Bye day')}</span>
      <div>
        <strong>{t('No games count today.')}</strong>
        <p>{t('Bid on the chopped team’s players now.')} {t(`Every claim is settled together ${award} ET, before the next game that counts.`)}</p>
      </div>
    </section>
  )
}

/**
 * The chopping block: the lowest projected finishers this week, queueing for the blade. The highest of them is first
 * and the team the chop would take is last, each face more scared than the one before. A projection, and it says so.
 */
function ChoppingBlock({ board, sport }: { board: SurvivalBoard; sport: string | null | undefined }) {
  const t = useGuillyT()
  const rows = board.choppingBlock
  if (!rows.length) return null
  const projected = board.choppingBlockBasis === 'projected'
  const lowest = rows[rows.length - 1]!
  const lead = rows.length > 1 ? rows[rows.length - 2]!.value - lowest.value : null
  return (
    <section className="gsb-card gsb-block" aria-label={t('The chopping block')} data-testid="gsb-chopping-block">
      <h3 className="gsb-card-head">
        <span className="gsb-block-title"><Axe aria-hidden className="gsb-block-axe" />{t('On the chopping block')}</span>
        <span>{projected ? t('Lowest projected') : board.roto ? t('Lowest roto totals') : t('Lowest scores so far')}</span>
      </h3>
      <ol className="gsb-queue" data-count={rows.length}>
        {rows.map((r: ChoppingBlockRow) => (
          <li
            key={r.rosterId}
            className="gsb-queue-spot"
            data-heat={r.fromBottom}
            data-blade={r.onTheBlade || undefined}
            data-me={r.isMe || undefined}
            data-testid={`gsb-block-${r.rosterId}`}
          >
            <Head className="gsb-queue-face" sport={sport} mood={r.onTheBlade ? 'terrified' : r.fromBottom >= 4 ? 'calm' : 'nervous'} />
            <strong>{r.name}</strong>
            {r.isMe ? <em>{t('You')}</em> : null}
            <b>{fmtPts(r.value)}</b>
            <small>
              {r.onTheBlade ? (projected ? t('Next to go') : t('Chopped if it ended now')) : <>+{fmtPts(r.value - lowest.value)}<span className="gsb-sr"> {t('above the bottom')}</span></>}
            </small>
          </li>
        ))}
      </ol>
      <p className="gsb-foot">
        {projected
          ? `${t('Score so far plus the projection for the games left.')}${lead != null ? ` ${t(`${lowest.name} is ${fmtPts(lead)} from climbing off the bottom.`)}` : ''}`
          : board.roto
            ? t('Ranked by roto total for the period: each category ranks every team still alive, best earns the most points.')
            : t('No projection for this week, so the block is ranked by score so far.')}
      </p>
    </section>
  )
}

/**
 * What you need: the points still to come from your players left that clear the projected chop line, the chance
 * that they do, and — in a daily sport — the rivals near the line who have more games left than you.
 */
function NeedCard({ board }: { board: SurvivalBoard }) {
  const t = useGuillyT()
  const need = board.need
  const edges = board.gamesEdge
  if (!need && !edges.length) return null
  const players = need?.playersLeft
  const from = players != null ? `from your ${players} ${players === 1 ? 'player' : 'players'} left` : 'from your players left'
  return (
    <section className="gsb-card gsb-need" aria-label={t('What you need')} data-testid="gsb-need">
      <h3 className="gsb-card-head">
        <span className="gsb-block-title"><Target aria-hidden className="gsb-need-icon" />{t('What you need')}</span>
        {need ? <span>Projected chop line {fmtPts(need.cutLine)}</span> : <span>{t('Games left')}</span>}
      </h3>
      {need ? (
        <div className="gsb-need-body">
          <p className="gsb-need-line" data-testid="gsb-need-line">
            {need.required > 0 ? (
              <><b>{fmtPts(need.required)} pts</b> {t(`${from} to clear the line.`)}</>
            ) : (
              <><b>{t('Already clear.')}</b> {t('You finish above the projected line even if your players score nothing more.')}</>
            )}
          </p>
          <details className="gsb-door">
            <summary>{t('See the numbers')}</summary>
            <div className="gsb-need-figs">
            <span><small>{t('You have')}</small><b>{fmtPts(need.current)}</b></span>
            <span><small>{t('Projected to add')}</small><b>{fmtPts(need.projected)}</b></span>
            {need.required > 0 ? (
              <span data-band={need.margin >= 0 ? 'safe' : 'chop_zone'} data-testid="gsb-need-margin">
                <small>{need.margin >= 0 ? t('Projected to clear by') : t('Projected short by')}</small><b>{fmtPts(Math.abs(need.margin))}</b>
              </span>
            ) : null}
            {need.safePct != null ? (
              <span data-band={oddsBand(need.safePct)} data-testid="gsb-need-odds"><small>{t('Chance you do')}</small><b>{need.safePct}%</b></span>
            ) : null}
            </div>
          </details>
        </div>
      ) : null}
      {edges.length ? (
        <ul className="gsb-edges" data-testid="gsb-games-edge">
          {edges.map((e) => (
            <li key={e.rosterId} data-testid={`gsb-edge-${e.rosterId}`}>
              <strong>{e.name}</strong> {t(`has ${e.more} more ${e.more === 1 ? 'game' : 'games'} left than you`)}
              <small>{t(`${e.gamesLeft} to your ${e.myGamesLeft}`)}</small>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** "Tue, Oct 1, 9:02 AM ET": a stored time, in the league's clock. */
function easternStamp(iso: string, language?: string | null): string {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  return `${new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)} ET`
}

/** A week already chopped, as a receipt: only what the chop stored, nothing inferred. */
function ReceiptCard({ receipt, roto }: { receipt: ChopReceipt; roto: boolean }) {
  const { language } = useOptionalLanguage()
  const t = useGuillyT()
  return (
    <section className="gsb-card gsb-receipt" aria-label={`Chop receipt, week ${receipt.week}`} data-testid="gsb-receipt">
      <h3 className="gsb-card-head">
        <span className="gsb-block-title"><Receipt aria-hidden className="gsb-need-icon" />{t('Chop receipt')}</span>
        <span>{t(`Week ${receipt.week}`)}</span>
      </h3>
      <ol className="gsb-receipt-rows">
        {receipt.bottom.map((r) => (
          <li key={r.rosterId} data-chopped={r.chopped || undefined} data-me={r.isMe || undefined} data-testid={`gsb-receipt-${r.rosterId}`}>
            <span className="gsb-receipt-name">{r.chopped ? <Skull aria-hidden /> : null}{r.name}{r.isMe ? <em>{t('You')}</em> : null}</span>
            <span className="gsb-receipt-dots" aria-hidden />
            <b>{fmtPts(r.points)}</b>
          </li>
        ))}
      </ol>
      <dl className="gsb-receipt-facts">
        <div><dt>{t('Chop line')}</dt><dd data-testid="gsb-receipt-line">{fmtPts(receipt.chopLine)}{roto ? ' roto' : ''}</dd></div>
        {receipt.tiebreak ? <div data-testid="gsb-receipt-tiebreak"><dt>{t('Tiebreak')}</dt><dd>{receipt.tiebreak}</dd></div> : null}
        {receipt.commissionerDecided ? <div data-testid="gsb-receipt-commish"><dt>{t('Decided by')}</dt><dd>{t('The commissioner')}</dd></div> : null}
        {receipt.ranAt ? <div data-testid="gsb-receipt-ran"><dt>{t('Chop ran')}</dt><dd>{easternStamp(receipt.ranAt, language)}</dd></div> : null}
      </dl>
      {receipt.corrections.length ? (
        <div className="gsb-receipt-corr" data-testid="gsb-receipt-corrections">
          <p>{t('Stat corrections after the chop')}{receipt.correctedAt ? ` · ${easternStamp(receipt.correctedAt, language)}` : ''}</p>
          <ul>
            {receipt.corrections.map((c) => (
              <li key={c.rosterId}>
                <span>{c.name}</span>
                <span>{fmtPts(c.before)} → <b>{fmtPts(c.after)}</b></span>
              </li>
            ))}
          </ul>
          <small>
            {receipt.wouldHaveChopped.length
              ? t(`The corrected scores would have chopped ${receipt.wouldHaveChopped.join(' and ')}. The chop stands.`)
              : t('The scores above are corrected. The chop stands.')}
          </small>
        </div>
      ) : null}
    </section>
  )
}

function Rival({ label, row, me }: { label: string; row: BoardRow | null; me: BoardRow | null }) {
  const t = useGuillyT()
  if (!row || !me) return null
  const diff = row.points != null && me.points != null ? row.points - me.points : null
  return (
    <div className="gsb-rival" data-tier={row.tier} data-testid={`gsb-rival-${label === t('To pass') ? 'above' : 'below'}`}>
      <span className="gsb-rival-label">{label}</span>
      <strong>{row.name}</strong>
      <span className="gsb-rival-pts">
        {fmtPts(row.points)}
        {diff != null ? <small>{t(diff >= 0 ? `+${fmtPts(diff)} ahead of you` : `${fmtPts(-diff)} behind you`)}</small> : null}
      </span>
    </div>
  )
}

function WeekPicker({ picker }: { picker: BoardWeekPicker }) {
  const t = useGuillyT()
  const i = picker.weeks.indexOf(picker.selected)
  const prev = i > 0 ? picker.weeks[i - 1] : null
  const next = i >= 0 && i < picker.weeks.length - 1 ? picker.weeks[i + 1] : null
  return (
    <span className="gsb-weeks" data-testid="gsb-week-picker">
      <button type="button" aria-label={t('Earlier week')} disabled={prev == null} onClick={() => prev != null && picker.onSelect(prev)} data-testid="gsb-week-prev">
        <ChevronLeft aria-hidden />
      </button>
      <span aria-live="polite">{picker.label}</span>
      <button type="button" aria-label={t('Later week')} disabled={next == null} onClick={() => next != null && picker.onSelect(next)} data-testid="gsb-week-next">
        <ChevronRight aria-hidden />
      </button>
    </span>
  )
}

export function GuillySurvivalBoard({ board, sport, actions = [], sourceNote, loading, error, onRetry, weekLabel, chopAt, weekPicker, extra, afterGraveyard, onRemoveLastWords }: {
  board: SurvivalBoard | null
  /** Whose ball the heads are (lib/guillotine/guillyArt.ts). Absent: the football. */
  sport?: string | null
  actions?: BoardAction[]
  /** Imported leagues: "Scores from Sleeper" — the provider runs the chop. */
  sourceNote?: string | null
  loading?: boolean
  error?: string | null
  /** Try the load again. Absent: the error is only said. */
  onRetry?: () => void
  /** "Week 7 of 24" for the eyebrow; the board's own "Week 7" when absent. */
  weekLabel?: string | null
  /** When this week's chop locks (ISO). Draws the countdown; nothing for a week already chopped. */
  chopAt?: string | null
  weekPicker?: BoardWeekPicker | null
  /** Drawn under the list and above the graveyard: this week's chop moment, on the page that has one. */
  extra?: ReactNode
  /** Drawn under the graveyard (or where it would be): the Ghost league, chopped managers' season of calls. */
  afterGraveyard?: ReactNode
  /** The commissioner taking a chopped team's last words down. Absent for everyone else: no button is drawn. */
  onRemoveLastWords?: (rosterId: string) => void
}) {
  const t = useGuillyT()
  if (error) {
    return (
      <div className="gsb gsb-error-box">
        <p className="gsb-error" role="alert">{error}</p>
        {onRetry ? <button type="button" className="gsb-btn" onClick={onRetry}>{t('Try again')}</button> : null}
      </div>
    )
  }
  if (loading || !board) return <GuillyBoardLoading />
  const b = board
  const art = boardScene(b)
  const zoned = b.scored || b.projected
  // The team the list's chop zone marks first: the lowest score right now. Only while a scored week is being played.
  const lowestNow = b.scored && !b.final && b.choppingBlockBasis === 'projected' ? [...b.rows].filter((r) => r.tier === 'chop_zone').sort((x, y) => (x.points ?? 0) - (y.points ?? 0))[0] ?? null : null
  const listNote = b.final
    ? t('Final')
    : b.chopCount === 0
      ? t('No chop this week')
      : b.projected
        ? t('Projected · no scores yet')
        : b.chopCount > 1
          ? t(`${b.chopCount} chopped this week`)
          : b.roto ? t('Lowest roto total is chopped') : t('Lowest score is chopped')
  return (
    <div className="gsb" data-testid="guilly-survival-board" data-status={b.status} data-source={b.source} data-order={b.order}>
      <ByeDayBanner byeDay={b.byeDay} />
      <GuillySceneBox scene={art.scene} className="gsb-hero" data-status={b.status} role="region" aria-label={t('Your week')}>
        <div className="gsb-hero-grid">
          <div className="gsb-hero-text">
            <p className="gsb-eyebrow" data-testid="gsb-eyebrow">
              {weekLabel != null ? t(weekLabel) : b.week != null ? t(`Week ${b.week}`) : t('This week')}{b.notCountingWeek != null ? ` ${t('preview')}` : ''} · {t('You vs. the league')}
            </p>
            <h2 className="gsb-headline" data-testid="gsb-headline">{t(b.headline)}</h2>
            <p className="gsb-detail">{t(b.detail)}</p>
            {b.me && (b.me.safePct != null || b.me.playersLeft != null || b.scored) ? (
              <div className="gsb-score-row">
                {b.me.safePct != null ? (
                  <span className="gsb-odds" data-testid="gsb-my-odds" data-band={oddsBand(b.me.safePct)}><small>{t('Chance safe')}</small><b>{b.me.safePct}%</b></span>
                ) : null}
                {b.scored ? <span><small>{t('Your score')}</small><b>{fmtPts(b.me.points)}</b></span> : null}
                {b.scored ? (
                  b.status === 'chop_zone'
                    ? <span><small>{t('Safe at')}</small><b>{fmtPts(b.safeScore)}</b></span>
                    : <span><small>{t('Chop line')}</small><b>{fmtPts(b.cutScore)}</b></span>
                ) : null}
                {b.me.playersLeft != null ? (
                  <span data-testid="gsb-my-left">
                    <small>{t('Players left')}</small>
                    {/* The games, only when they say more than the players do: a daily sport. */}
                    <b>{b.me.playersLeft}{(b.me.gamesLeft ?? 0) > b.me.playersLeft ? <i> · {t(`${b.me.gamesLeft} games`)}</i> : null}</b>
                  </span>
                ) : null}
              </div>
            ) : null}
            {actions.length ? (
              <div className="gsb-actions">
                {actions.map((a) =>
                  a.href != null ? (
                    <Link key={a.label} href={a.href} className="gsb-btn" data-primary={a.primary || undefined}>{t(a.label)}</Link>
                  ) : (
                    <button key={a.label} type="button" className="gsb-btn" data-primary={a.primary || undefined} onClick={a.onClick}>{t(a.label)}</button>
                  ),
                )}
              </div>
            ) : null}
          </div>
          <div className="gsb-hero-art">
            <GuillyRig sport={sport} state={art.rig} heads={b.final ? Math.max(1, b.chopCount) : 1} className="gsb-hero-rig" />
            <div className="gsb-plate">
              {art.underBlade ? (
                <p className="gsb-under" data-testid="gsb-under-blade">
                  <small>{b.choppingBlockBasis === 'projected' ? (b.scored ? t('Projected to go') : t('Next to go')) : t('Under the blade')}</small>
                  <strong>{art.underBlade.isMe ? t('You') : art.underBlade.name}</strong>
                  {/*
                    🛑 THE HERO AND THE LIST NAMED DIFFERENT TEAMS AND NEITHER SAID WHY. The block is ranked by
                    projected finish (owner, 2026-12-02); the list's chop zone is the lowest score right now. When
                    they are not the same team, the hero names both.
                  */}
                  {lowestNow && lowestNow.rosterId !== art.underBlade.rosterId ? (
                    <small className="gsb-under-now" data-testid="gsb-lowest-now">{t('Lowest right now:')} {lowestNow.isMe ? t('You') : lowestNow.name}</small>
                  ) : null}
                </p>
              ) : null}
              {chopAt && !b.final ? <ChopClock target={chopAt} caption={b.chopLabel ? t(b.chopLabel) : null} /> : null}
              <p className="gsb-alive">{b.alive} {t(b.final ? 'played' : 'alive')}{b.graveyard.length ? ` · ${b.graveyard.length} ${t('chopped')}` : ''}</p>
            </div>
          </div>
        </div>
        <Strip board={b} />
      </GuillySceneBox>

      {b.receipt ? <ReceiptCard receipt={b.receipt} roto={b.roto} /> : null}

      {/*
        The list comes straight after the hero (2026-12-20). Three cards sat between them, and on a phone the list
        every manager came for started a screen and a half down. What you need, the chopping block and the race
        around you now follow the list.
      */}
      <section className="gsb-card" aria-label={t('Every team against the chop line')}>
        <h3 className="gsb-card-head">
          <span>{t('Who is getting chopped')}</span>
          {weekPicker && weekPicker.weeks.length > 1 ? <WeekPicker picker={weekPicker} /> : <span data-testid="gsb-list-note">{listNote}</span>}
        </h3>
        {weekPicker && weekPicker.weeks.length > 1 ? <p className="gsb-list-note" data-testid="gsb-list-note">{listNote}</p> : null}
        {b.rows.length === 0 ? (
          <p className="gsb-empty" data-testid="gsb-empty">{t('The chop line appears once the season has started.')}</p>
        ) : (
          <ol className="gsb-rows" data-testid="gsb-rows">
            {b.rows.map((r) => (
              <li key={r.rosterId} data-on-block={r.onBlock || undefined}>
                {r.blockAbove ? (
                  <div className="gsb-blockbar" data-testid="gsb-block-bar">
                    <Axe aria-hidden />
                    <span>{t('On the chopping block')}</span>
                    <small>{b.order === 'chop_top' ? 'Top' : t('Bottom')} {b.rows.filter((x) => x.onBlock).length}</small>
                  </div>
                ) : null}
                {r.cutAbove ? (
                  <div className="gsb-cut" data-testid="gsb-chop-line"><span>{b.projected ? t('Projected chop zone') : t('Chop zone')}</span></div>
                ) : r.zoneStart ? (
                  <div className="gsb-zone" data-tier={r.zoneStart} data-testid={`gsb-zone-${r.zoneStart}`}>{t(ZONE_NAME[r.zoneStart])}</div>
                ) : null}
                <div className="gsb-row" data-tier={zoned ? r.tier : undefined} data-me={r.isMe || undefined} data-testid={`gsb-row-${r.rosterId}`}>
                  <span className="gsb-rank">{r.rank ?? ''}</span>
                  <span className="gsb-avatar"><Head className="gsb-face" sport={sport} mood={b.final && r.tier === 'chop_zone' ? 'ko' : zoned ? guillyMood(r.tier) : 'calm'} /></span>
                  <span className="gsb-name">
                    <strong>{r.name}{r.isMe ? <em>{t('You')}</em> : null}</strong>
                    {rowNote(b, r) ? <small>{t(rowNote(b, r))}</small> : null}
                    {rowOutlook(r, t) ? <small className="gsb-row-left" data-testid={`gsb-left-${r.rosterId}`}>{rowOutlook(r, t)}</small> : null}
                  </span>
                  <span className="gsb-pts">
                    {fmtPts(r.points)}
                    {r.safePct != null ? <small className="gsb-row-odds" data-band={oddsBand(r.safePct)} data-testid={`gsb-odds-${r.rosterId}`}>{r.safePct}% {t('safe')}</small> : null}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
        {b.final ? null : (
          <p className="gsb-foot">
            {sourceNote ?? (b.chopLabel ? `${t('Chop runs after stat corrections')} · ${t(b.chopLabel)}` : t('Chop runs after stat corrections'))}
          </p>
        )}
        {b.hasOdds ? (
          <details className="gsb-door gsb-door-foot">
            <summary>{t('What “% safe” means')}</summary>
            <p>{t('We play out the rest of the week 4,000 times from each team’s score and the projection for the games it has left. It is a projection, not a promise.')}</p>
          </details>
        ) : null}
      </section>

      <NeedCard board={b} />
      <ChoppingBlock board={b} sport={sport} />

      {b.me && b.scored && !b.final && (b.above || b.below) ? (
        <section className="gsb-race" aria-label={t('The race around you')}>
          <Rival label={t('To pass')} row={b.above} me={b.me} />
          <Rival label={t('Chasing you')} row={b.below} me={b.me} />
        </section>
      ) : null}

      {extra}

      {b.graveyard.length ? (
        <section className="gsb-card gsb-yard-card" aria-label={t('Chopped teams')}>
          <GuillySceneBox scene="graveyard" className="gsb-yard">
            <h3 className="gsb-yard-head">{t('Graveyard')} <span>{b.graveyard.length} {t('chopped')}</span></h3>
            <ol className="gsb-grave" data-testid="gsb-graveyard" tabIndex={b.graveyard.length > 3 ? 0 : undefined} aria-label={t('Chopped teams, newest first')}>
              {[...b.graveyard].sort((x, y) => (y.week ?? 0) - (x.week ?? 0)).map((g) => (
                <li key={g.rosterId} data-me={g.isMe || undefined} style={{ backgroundImage: `url(${guillyRig('stone')})` }}>
                  <span className="gsb-grave-week">{g.week != null ? t(`Wk ${g.week}`) : 'RIP'}</span>
                  <span className="gsb-grave-name">{g.name}{g.isMe ? ` ${t('(you)')}` : ''}</span>
                </li>
              ))}
            </ol>
          </GuillySceneBox>
          {/* Last words (lib/guillotine/lastWords.ts): what each chopped manager left the league, newest chop first. */}
          {b.graveyard.some((g) => g.lastWords) ? (
            <ul className="gsb-words" data-testid="gsb-last-words">
              {[...b.graveyard].filter((g) => g.lastWords).sort((x, y) => (y.week ?? 0) - (x.week ?? 0)).map((g) => (
                <li key={g.rosterId} data-testid={`gsb-last-words-${g.rosterId}`}>
                  <span className="gsb-words-who">{g.name}{g.isMe ? ` ${t('(you)')}` : ''}{g.week != null ? ` · ${t(`week ${g.week}`)}` : ''}</span>
                  <blockquote>“{censorProfanity(g.lastWords ?? '')}”</blockquote>
                  {onRemoveLastWords ? (
                    <button type="button" className="gsb-words-remove" onClick={() => onRemoveLastWords(g.rosterId)} data-testid={`gsb-last-words-remove-${g.rosterId}`}>
                      {t('Remove')}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {afterGraveyard}
    </div>
  )
}

/** The shape of the page while the league loads: the empty guillotine and the list to come, so nothing jumps. */
export function GuillyBoardLoading() {
  const t = useGuillyT()
  return (
    <div className="gsb gsb-loading" data-testid="gsb-loading" role="status">
      <GuillySceneBox scene="square-dusk" className="gsb-hero">
        <div className="gsb-hero-grid">
          <div className="gsb-hero-text">
            <p className="gsb-headline">{t('Sharpening the blade…')}</p>
            <span className="gsb-bone" style={{ width: '70%' }} />
            <span className="gsb-bone" style={{ width: '46%' }} />
          </div>
          <div className="gsb-hero-art"><GuillyRig sport={null} state="idle" className="gsb-hero-rig" /></div>
        </div>
      </GuillySceneBox>
      <div className="gsb-card" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="gsb-row"><span /><span className="gsb-avatar gsb-bone" /><span className="gsb-bone" style={{ width: `${62 - i * 6}%` }} /><span className="gsb-bone" style={{ width: 44 }} /></div>
        ))}
      </div>
    </div>
  )
}
