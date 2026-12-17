'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { fillCopy } from '@/lib/i18n/quick-create-copy'
import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import type { RookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'
import type { RookieLotteryOddsRow } from '@/lib/rookie-order/specialRookieOrderService'
import type { RookieLotteryDrawFormat, RookieLotteryRanking } from '@/lib/rookie-order/specialRookieOrder'
import { RookieLotteryDrum, type DrumBall, type DrumDraw, type DrumTeam } from './RookieLotteryDrum'
import './rookie-lottery.css'

type Draw = WeightedLotteryResult['lotteryDraws'][number]
type Odds = Pick<RookieLotteryOddsRow, 'rosterId' | 'displayName' | 'weight' | 'oddsPercent'> & Partial<RookieLotteryOddsRow>
type LotteryView = {
  season: number
  activeSpecialMode: string | null
  isCommissioner: boolean
  scheduledAt: string | null
  ballCount: number
  odds: Odds[]
  viewerRosterIds?: string[]
  pickOwners?: Record<string, { rosterId: string; name: string }>
  ready: boolean
  warning: string | null
  chatPosted: boolean
  format?: RookieLotteryDrawFormat
  ranking?: RookieLotteryRanking
  rankedByPointsFor?: boolean
  projected?: boolean
  protectedTeams?: number
  protectedFloor?: number
  drawCount?: number
  finishBalls?: number[]
  finishOdds?: number[]
  supportsSpecialOrders?: boolean
  broadcast: RookieLotteryBroadcast
}

const TEAM_COLORS = [
  '#e5484d', '#1c7ed6', '#f2a20c', '#12a150', '#8e4ec6', '#0aa5b5', '#e8590c', '#d6409f',
  '#3e63dd', '#6a9c12', '#b5482a', '#0f8a8a', '#a04bd8', '#c2255c', '#4c6b8a', '#b58a00',
]
const teamColor = (index: number) => TEAM_COLORS[index] ?? `hsl(${Math.round(index * 137.5) % 360} 62% 44%)`

const pickLabel = (slot: number) => `1.${String(slot).padStart(2, '0')}`
const percent = (value: number) => `${value.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1 })}%`

function localInput(iso: string | null): string {
  if (!iso) return ''
  const instant = new Date(iso)
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function localTime(iso: string): string {
  return new Intl.DateTimeFormat(getAppIntlLocale(), {
    weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(iso))
}

/** A fact that only matters here: did the viewer ask their device for less motion? */
function useStill(): boolean {
  const [still, setStill] = useState(false)
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return
    const read = () => setStill(query.matches)
    read()
    query.addEventListener?.('change', read)
    return () => query.removeEventListener?.('change', read)
  }, [])
  return still
}

function Avatar({ name, src, color }: { name: string; src?: string | null; color: string }) {
  return (
    <span className="avatar" style={{ background: color }} aria-hidden>
      {Array.from(name)[0]}
      {src && <img src={src} alt="" onError={(event) => { event.currentTarget.style.display = 'none' }} />}
    </span>
  )
}

/** Finishes in a row that earn the same number of balls, worst first. */
type Finish = { from: number; to: number; balls: number; odds: number }
/** Finishes that earn the same balls and the same chance share a row. */
function groupFinishes(balls: readonly number[], odds: readonly number[]): Finish[] {
  const groups: Finish[] = []
  balls.forEach((count, index) => {
    const last = groups.at(-1)
    const chance = odds[index] ?? 0
    if (last?.balls === count && Math.abs(last.odds - chance) < 0.01) last.to = index + 1
    else groups.push({ from: index + 1, to: index + 1, balls: count, odds: chance })
  })
  return groups
}

/** The room has no draw to show: say why, and give a way out. */
function Notice({ title, children, links }: { title: string; children?: ReactNode; links: { href: string; label: string }[] }) {
  return (
    <section className="af-lotto notice">
      <header>
        <p role="status">{title}</p>
        {children}
        <div className="row">{links.map((link) => <Link key={link.href} className="button" href={link.href}>{link.label}</Link>)}</div>
      </header>
    </section>
  )
}

export function RookieLotteryBoard({ leagueId, requestedSeason, embedded = false }: {
  leagueId: string
  requestedSeason?: number
  embedded?: boolean
}) {
  const { t } = useOptionalLanguage()
  const text = useCallback((key: string, values: Record<string, string | number> = {}) => fillCopy(t(`rookieLottery.${key}`), values), [t])
  const endpoint = `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/rookie-draft-order`
  const [view, setView] = useState<LotteryView | null>(null)
  const [start, setStart] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Signed in, but not in this league: its page would turn them away too. */
  const [outsider, setOutsider] = useState(false)
  const [loading, setLoading] = useState(true)
  const still = useStill()
  /** Server clock minus this device's clock, so every screen in the league reveals together. */
  const skew = useRef(0)

  const refresh = useCallback(async () => {
    const response = await fetch(`${endpoint}?mode=nba_lottery`, { cache: 'no-store' })
    if (!response.ok) {
      const closed = response.status === 401 || response.status === 403 || response.status === 404
      setOutsider(closed)
      throw new Error(text(closed ? 'membersOnly' : response.status === 400 ? 'none' : 'unavailable'))
    }
    const next = await response.json() as LotteryView
    if (!next.broadcast) throw new Error(text('none'))
    if (requestedSeason && requestedSeason !== next.season) {
      const historical = await fetch(`${endpoint}?liveSeason=${requestedSeason}`, { cache: 'no-store' })
      const event = historical.ok ? await historical.json() : null
      const result = event?.broadcast?.result as RookieLotteryBroadcast['result']
      if (!result) throw new Error(text('unavailable'))
      const names = new Map(result.slotOrder.map((slot) => [slot.rosterId, slot.displayName]))
      Object.assign(next, {
        season: requestedSeason, activeSpecialMode: null, isCommissioner: false, scheduledAt: event.scheduledAt,
        ballCount: result.ballCount ?? 14, format: result.format ?? 'classic', drawCount: result.lotteryDraws.length,
        projected: false, protectedFloor: 0, protectedTeams: 0, pickOwners: {}, broadcast: event.broadcast,
        odds: result.oddsSnapshot.map((entry) => ({ ...entry, displayName: names.get(entry.rosterId) ?? 'Franchise' })),
      })
    }
    skew.current = next.broadcast.serverNow - Date.now()
    setView((current) => current && current.broadcast.serverNow > next.broadcast.serverNow
      ? { ...next, broadcast: current.broadcast }
      : next)
  }, [endpoint, requestedSeason, text])

  useEffect(() => {
    void refresh().catch((failure: Error) => setError(failure.message)).finally(() => setLoading(false))
  }, [refresh])

  const season = view?.season
  const complete = Boolean(view?.broadcast.result)
  const live = Boolean(view?.broadcast.startedAt && !complete)
  const watching = Boolean(view && !complete && view.activeSpecialMode === 'nba_lottery')
  const originTime = view?.scheduledAt ?? null

  const poll = useCallback(async () => {
    if (!season || document.visibilityState === 'hidden') return
    try {
      const response = await fetch(`${endpoint}?liveSeason=${season}`, { cache: 'no-store' })
      if (!response.ok) return
      const next = await response.json() as { scheduledAt: string | null; broadcast: RookieLotteryBroadcast }
      skew.current = next.broadcast.serverNow - Date.now()
      setView((current) => current && current.broadcast.serverNow <= next.broadcast.serverNow
        ? { ...current, scheduledAt: next.scheduledAt, broadcast: next.broadcast }
        : current)
      // The full read adds the seated order. The last ball does not wait for it.
      if (next.broadcast.result) await refresh()
    } catch { /* Retry the read on the next poll. */ }
  }, [endpoint, refresh, season])

  const interval = live || (originTime && Date.parse(originTime) < Date.now() + 60_000) ? 2_500 : 5_000
  useEffect(() => {
    if (!watching) return
    const timer = window.setInterval(() => { void poll() }, interval)
    const full = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh().catch(() => {})
    }, 60_000)
    return () => { window.clearInterval(timer); window.clearInterval(full) }
  }, [interval, poll, refresh, watching])

  // Ask again just after each ball is due, so the reveal lands on time instead of on the next poll.
  const revealedCount = view?.broadcast.revealed.length ?? 0
  const nextReveal = live ? view?.broadcast.revealTimes?.[revealedCount] : undefined
  useEffect(() => {
    if (!nextReveal) return
    const wait = nextReveal - (Date.now() + skew.current) + 60 + Math.random() * 180
    const timer = window.setTimeout(() => { void poll() }, Math.max(0, wait))
    return () => window.clearTimeout(timer)
  }, [nextReveal, poll])

  useEffect(() => setStart(localInput(originTime)), [originTime])
  useEffect(() => {
    if (!complete || view?.chatPosted || !view?.isCommissioner) return
    const timer = window.setTimeout(() => { void refresh().catch(() => {}) }, 3_000)
    return () => window.clearTimeout(timer)
  }, [complete, refresh, view?.chatPosted, view?.isCommissioner])

  // ---- Replay: the same balls on the same clock, for anyone who missed it. ----
  const result = view?.broadcast.result ?? null
  const replaySteps = useMemo(() => {
    if (!result?.revealOffsetsMs || !result.lotteryDraws.every((pick) => pick.ball)) return null
    return { picks: [...result.lotteryDraws].reverse(), offsets: result.revealOffsetsMs }
  }, [result])
  const [replayed, setReplayed] = useState<number | null>(null)
  useEffect(() => {
    if (replayed === null || !replaySteps) return
    if (replayed >= replaySteps.picks.length) {
      const timer = window.setTimeout(() => setReplayed(null), 4_000)
      return () => window.clearTimeout(timer)
    }
    const wait = replaySteps.offsets[replayed] - (replaySteps.offsets[replayed - 1] ?? 0)
    const timer = window.setTimeout(() => setReplayed(replayed + 1), wait)
    return () => window.clearTimeout(timer)
  }, [replayed, replaySteps])

  const replaying = replayed !== null && replaySteps !== null
  const released: Draw[] = replaying ? replaySteps.picks.slice(0, replayed) : view?.broadcast.revealed ?? []

  // ---- A ball that just came out: the drum shows it first, then the page names the team. ----
  // Null until the first read is handled: picks already public show at once, with no empty frame.
  const [landedCount, setLanded] = useState<number | null>(null)
  const landed = landedCount ?? released.length
  const [drop, setDrop] = useState<(DrumDraw & { key: string }) | null>(null)
  const track = replaying ? 'replay' : 'live'
  const seen = useRef<{ track: string; count: number } | null>(null)
  const total = view ? (view.broadcast.drawCount || view.drawCount || 0) : 0
  const newest = released.at(-1)
  const newestKey = newest ? `${track}-${newest.rosterId}` : track
  const offsets = replaySteps?.offsets
  useEffect(() => {
    if (!view) return
    const previous = seen.current
    const count = released.length
    seen.current = { track, count }
    const times = offsets ?? view.broadcast.revealTimes ?? []
    const gap = times.length > 1 ? (times[count] ?? times[count - 1] + 60_000) - times[count - 1] : 60_000
    if (newest?.ball && previous?.track === track && count === previous.count + 1) {
      setDrop({ key: newestKey, ball: newest.ball, teamId: newest.rosterId, interval: gap, hold: count === total })
      if (still || embedded) { setLanded(count); return }
      const timer = window.setTimeout(() => setLanded(count), Math.round(1250 * Math.min(1, gap / 3800)))
      return () => window.clearTimeout(timer)
    }
    setLanded(count)
    setDrop(null)
    // Keyed on the newest ball: nothing else changes what is on show.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestKey, released.length, track, Boolean(view)])

  // Confetti for the first pick, and only when it was watched.
  const finalLanded = landed === total && total > 0 && drop?.hold === true
  useEffect(() => {
    if (!finalLanded || still || embedded) return
    void import('canvas-confetti').then(({ default: confetti }) => {
      const colors = ['#64e6ff', '#ffca73', '#ffffff', '#1c7ed6']
      void confetti({ particleCount: 90, spread: 75, origin: { x: 0.25, y: 0.55 }, angle: 60, colors, disableForReducedMotion: true })
      void confetti({ particleCount: 90, spread: 75, origin: { x: 0.75, y: 0.55 }, angle: 120, colors, disableForReducedMotion: true })
    }).catch(() => {})
  }, [embedded, finalLanded, still])

  // ---- The countdown to a scheduled draw. ----
  const [now, setNow] = useState(() => Date.now())
  const counting = Boolean(originTime && !view?.broadcast.startedAt && Date.parse(originTime) > now + skew.current)
  useEffect(() => {
    if (!originTime) return
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [originTime])

  const odds = useMemo(() => view?.odds ?? [], [view?.odds])
  const teamIndex = useMemo(() => new Map(odds.map((row, index) => [row.rosterId, index])), [odds])
  const ownBalls = !result || Boolean(replaySteps)
  const early = useMemo(() => groupFinishes(odds.length || result ? [] : view?.finishBalls ?? [], view?.finishOdds ?? []), [odds.length, result, view?.finishBalls, view?.finishOdds])
  // Before the season no ball has a team yet, so the drum colors them by what each finish earns.
  const contents = JSON.stringify(early.length
    ? early.map((group) => [`finish-${group.from}`, '', null, group.balls * (group.to - group.from + 1)])
    : odds.map((row) => [row.rosterId, row.displayName, row.avatarUrl ?? null, row.weight]))
  const drum = useMemo(() => {
    const rows = JSON.parse(contents) as [string, string, string | null, number][]
    const teams: DrumTeam[] = rows.map(([id, name, logo], index) => ({ id, name, logo, color: teamColor(index) }))
    const balls: DrumBall[] = []
    if (ownBalls) for (const [id, , , weight] of rows) for (let i = 0; i < weight; i++) balls.push({ number: balls.length + 1, teamId: id })
    else for (let i = 1; i <= (view?.ballCount ?? 14); i++) balls.push({ number: i, teamId: null })
    return { teams, balls }
  }, [contents, ownBalls, view?.ballCount])

  const shown = released.slice(0, landed)
  // The last ball arrives together with the result, so the draw is on until that ball has landed.
  const rolling = live || replaying || (complete && landed < total && drop !== null)
  // After 1.01 lands, only the winner's balls are left in the drum.
  const outKey = (rolling ? shown : finalLanded ? shown.slice(0, -1) : []).map((pick) => pick.rosterId).join(' ')
  const out = useMemo(() => new Set(outKey ? outKey.split(' ') : []), [outKey])

  async function change(method: 'PATCH' | 'POST', body?: object) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(endpoint, {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || text('failed'))
      if (data.broadcast) {
        skew.current = data.broadcast.serverNow - Date.now()
        setView((current) => current && { ...current, broadcast: data.broadcast })
      } else await refresh()
      if (data.warning) setError(data.warning)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : text('failed'))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  const leagueHref = `/league/${encodeURIComponent(leagueId)}`
  const back = { href: leagueHref, label: t('league.common.backToLeague') }
  if (loading) return <p role="status" className="text-sm text-white/70">{text('loading')}</p>
  if (!view) {
    const title = error ?? text('unavailable')
    if (embedded) return <p role="status" className="text-sm text-amber-200">{title}</p>
    return <Notice title={title} links={[outsider ? { href: '/core', label: text('leagues') } : back]} />
  }
  if (view.activeSpecialMode !== 'nba_lottery' && !result) {
    if (embedded) return <p className="text-sm text-white/70">{text('none')}</p>
    const settings = { href: `${leagueHref}?view=settings&settingsPanel=draft`, label: text('setup') }
    return (
      <Notice title={text('none')} links={view.isCommissioner && view.supportsSpecialOrders ? [back, settings] : [back]}>
        {view.supportsSpecialOrders && <p>{text('none.help')}</p>}
      </Notice>
    )
  }

  const { broadcast, scheduledAt, isCommissioner, viewerRosterIds = [], pickOwners = {} } = view
  const format = view.format ?? 'nba_2027'
  const started = Boolean(broadcast.startedAt)
  const number = (value: number) => value.toLocaleString(getAppIntlLocale())
  const points = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1 })
  const ballsOf = (count: number) => count === 1 ? text('yours.countOne') : text('yours.count', { n: number(count) })
  const nameOf = (id: string) => odds[teamIndex.get(id) ?? -1]?.displayName ?? ''
  const avatarOf = (id: string) => odds[teamIndex.get(id) ?? -1]?.avatarUrl
  const colorOf = (id: string) => teamColor(teamIndex.get(id) ?? 0)

  const remaining = originTime ? Math.max(0, Date.parse(originTime) - (now + skew.current)) : 0
  const minutes = Math.floor(remaining / 60_000)
  const countdown = minutes >= 1440 ? text('time.days', { d: Math.floor(minutes / 1440), h: Math.floor(minutes / 60) % 24 })
    : minutes >= 60 ? text('time.hours', { h: Math.floor(minutes / 60), m: minutes % 60 })
      : text('time.minutes', { m: minutes, s: Math.floor(remaining / 1000) % 60 })
  const status = replaying ? text('status.replay') : rolling ? text('status.live') : complete ? text('status.done')
    : view.projected ? text('status.projected') : counting ? text('status.in', { time: countdown }) : text(early.length ? 'status.early' : 'status.waiting')

  // The board beside the drum: every drawn slot, 1.01 on top, filled from the bottom up.
  const countdownOrder = replaying || broadcast.countdown
  const ladder = Array.from({ length: total }, (_, index) => {
    const order = countdownOrder ? total - 1 - index : index
    const pick = shown[order]
    return { slot: pick?.pickSlot ?? index + 1, pick, next: rolling && !pick && order === shown.length }
  })
  const latest = rolling ? shown.at(-1) : shown.find((pick) => pick.pickSlot === Math.min(...shown.map((row) => row.pickSlot)))
  const nextSlot = ladder.find((row) => row.next)?.slot

  // The viewer's own teams, plus any team whose pick they traded for.
  const mine = odds.filter((row) => viewerRosterIds.includes(row.rosterId) || viewerRosterIds.includes(pickOwners[row.rosterId]?.rosterId ?? ''))
  const firstBall = new Map<string, number>()
  odds.reduce((next, row) => { firstBall.set(row.rosterId, next); return next + row.weight }, 1)
  const ballLine = (pick: Draw) => pick.ball ? text('ball', { n: pick.ball }) : pick.balls ? text('combo', { balls: pick.balls.join(', ') }) : ''

  /** Spots gained (or lost) against where the season left the team. */
  const moved = (pick: Draw) => pick.originalOrder - pick.pickSlot
  const moveLine = (pick: Draw) => {
    const spots = moved(pick)
    if (!spots) return text('move.none')
    return Math.abs(spots) === 1 ? text(spots > 0 ? 'move.upOne' : 'move.downOne') : text(spots > 0 ? 'move.up' : 'move.down', { n: Math.abs(spots) })
  }

  const canDraw = isCommissioner && !started && view.ready && odds.length > 0 && !counting
  const lotteryHref = `${leagueHref}/rookie-lottery?season=${view.season}`
  const settledOrder = complete && !replaying && landed >= total ? result : null
  const lotteryIds = new Set(odds.map((row) => row.rosterId))
  const rankedBy = view.rankedByPointsFor ? 'ranked.points' : `ranked.${view.ranking ?? 'record'}`
  const floor = view.protectedFloor ?? 0

  // Before the draw there is nothing to list, so what a manager came for sits beside the drum.
  const field = odds.length || early.at(-1)?.to || 0
  const beside = !embedded && field > 0 && !started && !replaying
  const controls = isCommissioner && (!started || settledOrder) && (
        <div className="card commish">
          <h3>{text('commish')}</h3>
          {!started && (confirming ? (
            <div className="confirm" role="group" aria-label={text('confirm')}>
              <p>{text('confirm')}</p>
              <div className="row">
                <button type="button" className="button primary" disabled={busy} autoFocus onClick={() => void change('POST')}>{text('confirm.go')}</button>
                <button type="button" className="button" disabled={busy} onClick={() => setConfirming(false)}>{text('confirm.cancel')}</button>
              </div>
            </div>
          ) : <>
            <button type="button" className="button primary" disabled={busy || !canDraw} onClick={() => setConfirming(true)}>{text('start')}</button>
            {!canDraw && <p>{counting ? text('waitForTime') : view.projected || !odds.length ? text('waitForSeason') : view.warning}</p>}
            <details>
              <summary>{text(scheduledAt ? 'schedule.change' : 'schedule')}</summary>
              <p>{text('schedule.help')}</p>
              <label>{text('schedule.label')}
                <input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} />
              </label>
              <div className="row">
                <button type="button" className="button" disabled={busy || !start} onClick={() => void change('PATCH', { scheduledAt: new Date(start).toISOString() })}>{text('schedule.save')}</button>
                {scheduledAt && <button type="button" className="button" disabled={busy} onClick={() => void change('PATCH', { scheduledAt: null })}>{text('schedule.clear')}</button>}
              </div>
            </details>
          </>)}
          {settledOrder && (view.chatPosted
            ? <p className="good">{text('posted')}</p>
            : <button type="button" disabled={busy} className="button" onClick={() => void change('PATCH', { action: 'publish_results' })}>{text('post')}</button>)}
        </div>
      )
  const yourBalls = mine.length > 0 ? (
        <div className="card yours">
          <h3>{text('yours')}</h3>
          <ul>
            {mine.map((row) => {
              const rank = (teamIndex.get(row.rosterId) ?? 0) + 1
              const from = firstBall.get(row.rosterId) ?? 1
              const bought = !viewerRosterIds.includes(row.rosterId)
              const sold = !bought && pickOwners[row.rosterId] && !viewerRosterIds.includes(pickOwners[row.rosterId].rosterId)
              const why = !row.record ? '' : view.rankedByPointsFor ? text('yours.whyPoints', { points: points(row.pointsFor), rank, total: odds.length })
                : view.ranking === 'max_pf' ? text('yours.whyMaxPf', { points: points(row.maxPf), rank, total: odds.length })
                  : text('yours.why', { record: row.record, rank, total: odds.length })
              return (
                <li key={row.rosterId}>
                  <div className="team"><Avatar name={row.displayName} src={row.avatarUrl} color={teamColor(rank - 1)} /><b>{row.displayName}</b></div>
                  <p className="count"><strong>{ballsOf(row.weight)}</strong><span><b>{percent(row.oddsPercent)}</b> {text('yours.first')}</span></p>
                  {ownBalls && (
                    <p className="balls" aria-label={text('combo', { balls: row.weight > 1 ? `${from}–${from + row.weight - 1}` : from })}>
                      {row.weight <= 12
                        ? Array.from({ length: row.weight }, (_, index) => <i key={index} style={{ background: teamColor(rank - 1) }}><b>{from + index}</b></i>)
                        : <><i style={{ background: teamColor(rank - 1) }}><b>{from}</b></i><em>–</em><i style={{ background: teamColor(rank - 1) }}><b>{from + row.weight - 1}</b></i></>}
                    </p>
                  )}
                  {why && <p>{why}</p>}
                  {floor > 0 && rank <= (view.protectedTeams ?? 0) && <p>{text('yours.floor', { pick: pickLabel(floor) })}</p>}
                  {row.limit && <p className="note">{text(`limit.${row.limit}`)}</p>}
                  {bought && <p className="note">{text('yours.bought', { team: row.displayName })}</p>}
                  {sold && <p className="note">{text('yours.sold', { team: pickOwners[row.rosterId].name })}</p>}
                </li>
              )
            })}
          </ul>
        </div>
      ) : viewerRosterIds.length > 0 && odds.length > 0 && (
        <p className="card quiet">{text(view.projected ? 'yours.zeroProjected' : 'yours.zero')}</p>
      )
  const finishes = early.length > 0 && (
        <div className="card finishes">
          <h3>{text('early')}</h3>
          <p>{text('early.lead')}</p>
          <table>
            <thead><tr><th scope="col">{text('early.rank')}</th><th scope="col">{text('early.balls')}</th><th scope="col">{text('early.first')}</th></tr></thead>
            <tbody>
              {early.map((group, index) => (
                <tr key={group.from}>
                  <th scope="row"><i style={{ background: teamColor(index) }} aria-hidden />{group.to > group.from ? `${group.from}–${group.to}` : group.from === 1 ? text('early.worst') : group.from}</th>
                  <td>{number(group.balls)}</td>
                  <td>{percent(group.odds)}</td>
                </tr>
              ))}
              <tr><th scope="row"><i aria-hidden />{text('order.playoff')}</th><td>0</td><td>—</td></tr>
            </tbody>
          </table>
          <p>{text(`ranked.${view.ranking ?? 'record'}`)}</p>
        </div>
      )

  return (
    <section className={`af-lotto${embedded ? ' embedded' : ''}`} aria-label={text('title', { season: view.season })}>
      <header>
        {!embedded && <Link className="back" href={back.href}>{back.label}</Link>}
        <p className="eyebrow"><span className="brand">All<b>Fantasy</b></span><span>{text('eyebrow')}</span></p>
        <h2>{text('title', { season: view.season })}</h2>
        <div className="statusline">
          <p className={`status${rolling ? ' live' : ''}`} role="status">{status}</p>
          <p className="chips"><span>{text(`format.${format}`)}</span>
            {field > 0 && <><span>{text('stage.teams', { n: field })}</span><span>{text('stage.balls', { n: number(view.ballCount) })}</span></>}
          </p>
        </div>
        {scheduledAt && !started && <p className="when">{localTime(scheduledAt)}</p>}
        {embedded && <Link className="button" href={lotteryHref}>{text('open')}</Link>}
      </header>

      {!embedded && field > 0 && (
        <div className={`stage${finalLanded ? ' final' : ''}`}>
          <div className="show">
            <RookieLotteryDrum teams={drum.teams} balls={drum.balls} mixing={rolling} out={out} draw={rolling || finalLanded ? drop : null} still={still} />
            <div className={`caption${beside ? ' empty' : ''}`} aria-live="polite">
              {latest ? (
                <div className={`winner${latest.pickSlot === 1 ? ' first' : ''}`} key={`${track}-${latest.rosterId}`}>
                  <strong className="slot">{pickLabel(latest.pickSlot)}</strong>
                  <Avatar name={latest.displayName} src={avatarOf(latest.rosterId)} color={colorOf(latest.rosterId)} />
                  <span className="who"><b>{latest.displayName}</b>
                    <small>{[ballLine(latest), latest.floorReached ? text('floor') : moveLine(latest), latest.pickSlot === 1 && latest.oddsPercentAtDraw !== undefined && text('chance', { percent: percent(latest.oddsPercentAtDraw) })].filter(Boolean).join(' · ')}</small>
                    {pickOwners[latest.rosterId] && <small>{text('table.owner', { team: pickOwners[latest.rosterId].name })}</small>}
                  </span>
                </div>
              ) : rolling && nextSlot ? <p className="next">{text('stage.next', { pick: pickLabel(nextSlot) })}</p> : null}
            </div>
          </div>
          {beside ? <div className="beside">{controls}{yourBalls}{finishes}</div> : total > 0 && (
            <ol className="ladder" aria-label={text('picks')}>
              {ladder.map(({ slot, pick, next }) => (
                <li key={slot} className={`${pick ? 'in' : ''}${next ? ' next' : ''}${slot === 1 ? ' top' : ''}${pick && viewerRosterIds.includes(pickOwners[pick.rosterId]?.rosterId ?? pick.rosterId) ? ' mine' : ''}`}>
                  <span className="slot">{pickLabel(slot)}</span>
                  {pick ? <><Avatar name={pick.displayName} src={avatarOf(pick.rosterId)} color={colorOf(pick.rosterId)} />
                    <span className="who"><b>{pick.displayName}</b>{pickOwners[pick.rosterId] && <small>{text('table.owner', { team: pickOwners[pick.rosterId].name })}</small>}</span>
                    {moved(pick) !== 0 && <span className={`move ${moved(pick) > 0 ? 'up' : 'down'}`} aria-label={moveLine(pick)}>{moved(pick) > 0 ? '▲' : '▼'} {Math.abs(moved(pick))}</span>}</>
                    : <span className="who hidden-pick">{next ? text('stage.next', { pick: pickLabel(slot) }) : text('hidden')}</span>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {(replaySteps && !embedded && !live) && (
        <div className="row center">
          <button type="button" className="button" onClick={() => { setDrop(null); setReplayed(replaying ? null : 0) }}>{text(replaying ? 'skip' : 'replay')}</button>
        </div>
      )}

      {!beside && controls}
      {error && <p role="alert" className="problem">{error}</p>}

      {!beside && yourBalls}

      {settledOrder && (
        <details className="card">
          <summary>{text('order')}</summary>
          <OrderGroup title={text('order.lottery')} rows={settledOrder.slotOrder.filter((slot) => lotteryIds.has(slot.rosterId))} />
          <OrderGroup title={text('order.playoff')} note={settledOrder.playoffPending ? text('order.pending') : null}
            rows={settledOrder.slotOrder.filter((slot) => !lotteryIds.has(slot.rosterId))} />
        </details>
      )}

      {odds.length > 0 && (
        <details className="card" open={!embedded && odds.length <= 16 ? true : undefined}>
          <summary>{text('table')}</summary>
          {!requestedSeason || view.activeSpecialMode ? <p>{text(rankedBy)}</p> : null}
          <table>
            <thead><tr><th scope="col">{text('table.team')}</th><th scope="col">{text('table.balls')}</th><th scope="col">{text('table.first')}</th></tr></thead>
            <tbody>
              {odds.map((row, index) => (
                <tr key={row.rosterId} className={viewerRosterIds.includes(row.rosterId) ? 'mine' : undefined}>
                  <th scope="row">
                    <span className="team"><Avatar name={row.displayName} src={row.avatarUrl} color={teamColor(index)} />
                      <span><b>{row.displayName}</b>
                        {row.record && <small>{view.ranking === 'max_pf' && row.maxPf != null ? text('table.maxPf', { points: points(row.maxPf) }) : text('table.record', { record: row.record, points: points(row.pointsFor) })}</small>}
                        {pickOwners[row.rosterId] && <small className="owner">{text('table.owner', { team: pickOwners[row.rosterId].name })}</small>}
                        {row.limit && <small>{text(`limit.${row.limit}`)}</small>}
                      </span>
                    </span>
                  </th>
                  <td>{number(row.weight)}</td>
                  <td>{percent(row.oddsPercent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {ownBalls && field > 0 && (
        <details className="card" open={early.length > 0 && !embedded ? true : undefined}>
          <summary>{text('how')}</summary>
          <ul className="how">
            <li>{text('how.balls')}</li>
            <li>{format === 'classic' ? text('how.top', { n: total }) : text('how.all')}</li>
            {format === 'weighted' && field > 3 && <li>{text('how.redraw', { pick: pickLabel(3) })}</li>}
            {format === 'nba_2027' && floor > 0 && (view.protectedTeams ?? 0) > 0 && (
              <li>{view.protectedTeams === 1 ? text('how.floorOne', { pick: pickLabel(floor) }) : text('how.floor', { n: view.protectedTeams!, pick: pickLabel(floor) })}</li>
            )}
            {format === 'nba_2027' && <li>{text('how.streak')}</li>}
            <li>{text('how.playoff')}</li>
          </ul>
        </details>
      )}
    </section>
  )
}

function OrderGroup({ title, rows, note }: { title: string; rows: { slot: number; rosterId: string; displayName: string }[]; note?: ReactNode }) {
  if (!rows.length) return null
  return (
    <div className="order">
      <h4>{title}</h4>
      {note && <p>{note}</p>}
      <ol>{rows.map((slot) => <li key={slot.rosterId}><span className="slot">{pickLabel(slot.slot)}</span>{slot.displayName}</li>)}</ol>
    </div>
  )
}
