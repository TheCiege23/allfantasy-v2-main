'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { CalendarClock, Check, Copy, LayoutGrid, Mail, MessageSquare, Settings2, Share2, Timer, Trophy, UserRound, X } from 'lucide-react'
import { copyInviteText } from '@/components/league/invite/LeagueInviteShare'
import { inviteShareMessage, smsInviteHref, whatsAppInviteHref } from '@/lib/league/league-invite-link'
import { LeagueInviteCard } from '@/components/invite/LeagueInviteCard'
import { useMyReferralLink } from '@/lib/referral/myReferralLink'
import { referralCodeOf, withReferralCode } from '@/lib/referral/referralShareLink'
import type { InviteLeagueCard as InviteLeagueCardData } from '@/lib/league-join/inviteLeagueCard'
import { formatRosterSummary } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { usePaidTeamIds } from '@/components/league/dues/PaidBadge'
import { buildGeneralGroups, buildWaiverGroups, groupScoringRules, resolveHubKind, type HubScoringCategory, type HubSettingsPayload } from '@/lib/league-settings-hub/hubModel'
import { fitPlayoffFormatToLeague, readPlayoffFormat } from '@/lib/league/native/nativeScreenModels'
import { FineTuneDoor } from '@/components/league-settings/fine-tune/FineTuneDoor'

/**
 * The pre-draft Draft tab, for every league that drafts on AllFantasy: every sport, team count and draft type.
 * Its layout follows the league page mockup the owner approved on 2026-12-05 — see the comment on
 * `PredraftDraftHome` below for the two moments and what sits behind doors.
 */

export type PredraftTeamRow = {
  id: string
  teamName: string
  ownerName: string
  avatarUrl: string | null
  draftPosition: number | null
  /** True when a real manager holds the seat (claimed, or an imported owner). */
  filled: boolean
}

export type PredraftDraftHomeProps = {
  leagueId: string
  leagueName: string
  sport: string
  teamCount: number
  teams: PredraftTeamRow[]
  draftTypeLabel: string
  rounds: number
  /** Seconds per pick; null = not set yet, 0 = untimed. */
  timerSeconds: number | null
  draftDateIso: string | null
  scoringLabel: string | null
  /** Empty when there is no link or the viewer may not invite: the invite block is hidden. */
  inviteUrl: string
  isCommissioner: boolean
  onOpenSettings: (panel: string | null) => void
  /** Commissioner, before the draft: opens "Fine-tune your league" (components/league-settings/fine-tune). Absent = no door. */
  onFineTune?: () => void
  /** Format-specific links (Zombie rules, chat) under the draftboard. */
  extra?: React.ReactNode
}

function timerLabel(seconds: number | null): string {
  if (seconds == null) return 'Clock not set'
  if (seconds <= 0) return 'No pick clock'
  if (seconds % 3600 === 0) return `${seconds / 3600} hr per pick`
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} min per pick`
  return `${seconds} sec per pick`
}

function draftDateLabel(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return null
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const card = 'rounded-2xl border border-white/[0.08] bg-white/[0.03]'
const sectionTitle = 'text-[17px] font-bold text-white'
const editLink = 'min-h-11 touch-manipulation px-1 text-sm font-bold text-[#ff8fb8] hover:text-[#ffb8d1]'

/**
 * "Share invite link" (league page mockup, owner 2026-12-05): one button that opens the AllFantasy invite sheet,
 * where copy, text, email, QR and the device's own share box live. `primary` is the page's one main button
 * (filling the league); on draft day, with seats still open, it steps down to a plain outline.
 */
function ShareInvite({ url, leagueName, sport, card, primary }: { url: string; leagueName: string; sport: string; card: InviteLeagueCardData; primary: boolean }) {
  const [canShare, setCanShare] = useState(false)
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<number | null>(null)
  useEffect(() => {
    setCanShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function')
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  const copy = async () => {
    const outcome = await copyInviteText(url)
    setCopied(outcome)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied('idle'), 2500)
  }
  const [sheetOpen, setSheetOpen] = useState(false)
  const systemShare = async () => {
    if (!canShare) return copy()
    try {
      await navigator.share({ title: leagueName || 'AllFantasy league', text: inviteShareMessage(leagueName), url })
    } catch {
      /* cancelled — nothing to report */
    }
  }

  return (
    <div data-testid="predraft-invite">
      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        className={primary ? mainButton : ghostButton}
        data-testid="predraft-invite-button"
      >
        <Share2 className="h-5 w-5" aria-hidden />
        Share invite link
      </button>
      {sheetOpen ? (
        <InviteSheet
          url={url}
          leagueName={leagueName}
          card={card}
          sport={sport}
          copied={copied}
          onCopy={() => void copy()}
          canShare={canShare}
          onSystemShare={() => void systemShare()}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
    </div>
  )
}

/**
 * The AllFantasy invite sheet: brand bar, the league card a friend will see on /join, and every way to send it.
 * Text and email are plain links (sms:, mailto:), so they work on every device without the system share box.
 */
function InviteSheet({
  url,
  leagueName,
  card,
  sport,
  copied,
  onCopy,
  canShare,
  onSystemShare,
  onClose,
}: {
  url: string
  leagueName: string
  card: InviteLeagueCardData
  sport: string
  copied: 'idle' | 'copied' | 'failed'
  onCopy: () => void
  canShare: boolean
  onSystemShare: () => void
  onClose: () => void
}) {
  const message = inviteShareMessage(leagueName)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const action =
    'flex min-h-[64px] touch-manipulation flex-col items-center justify-center gap-1 rounded-2xl border border-white/10 bg-white/[0.04] text-[12px] font-bold text-white/85 transition hover:border-[#ff3d81]/50 hover:bg-[#ff3d81]/10'
  const emailHref = `mailto:?subject=${encodeURIComponent(`Join ${leagueName || 'my league'} on AllFantasy`)}&body=${encodeURIComponent(`${message}\n\n${url}`)}`
  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
      data-testid="invite-sheet-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Invite friends to ${leagueName || 'your league'}`}
        className="w-full max-w-md overflow-hidden rounded-t-3xl border border-white/10 bg-[#0b1020] text-white shadow-2xl sm:rounded-3xl"
        // The join card reads these theme tokens; set here so the sheet looks the same on any page.
        style={{
          ['--accent' as string]: '#ff3d81',
          ['--text' as string]: '#f5f7ff',
          ['--muted' as string]: 'rgba(245,247,255,0.62)',
          ['--border' as string]: 'rgba(255,255,255,0.10)',
          ['--panel' as string]: '#111a33',
        }}
        onClick={(e) => e.stopPropagation()}
        data-testid="invite-sheet"
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[linear-gradient(110deg,rgba(255,61,129,0.22),rgba(34,211,238,0.10)_60%,transparent)] px-4 py-3">
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/af-shield-transparent.png" alt="" className="h-7 w-7" />
            <span className="text-[13px] font-black uppercase tracking-[0.18em]">AllFantasy</span>
            <span className="text-[12px] text-white/55">League invite</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-full text-white/70 hover:bg-white/10"
            aria-label="Close invite"
            data-testid="invite-sheet-close"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="space-y-4 p-4">
          <LeagueInviteCard name={leagueName} sport={sport} card={card} />
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="Send the invite">
            <a className={action} href={smsInviteHref(message, url)} data-testid="invite-sheet-text">
              <MessageSquare className="h-5 w-5 text-[#ffb8d1]" aria-hidden />
              Text
            </a>
            <a className={action} href={emailHref} data-testid="invite-sheet-email">
              <Mail className="h-5 w-5 text-[#ffb8d1]" aria-hidden />
              Email
            </a>
            <button type="button" className={action} onClick={onCopy} data-testid="invite-sheet-copy">
              {copied === 'copied' ? <Check className="h-5 w-5 text-emerald-300" aria-hidden /> : <Copy className="h-5 w-5 text-[#ffb8d1]" aria-hidden />}
              {copied === 'copied' ? 'Copied' : 'Copy link'}
            </button>
            {canShare ? (
              <button type="button" className={action} onClick={onSystemShare} data-testid="invite-sheet-more">
                <Share2 className="h-5 w-5 text-[#ffb8d1]" aria-hidden />
                More
              </button>
            ) : (
              <a className={action} href={whatsAppInviteHref(message, url)} target="_blank" rel="noopener noreferrer" data-testid="invite-sheet-whatsapp">
                <MessageSquare className="h-5 w-5 text-[#ffb8d1]" aria-hidden />
                WhatsApp
              </a>
            )}
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <div className="shrink-0 rounded-lg bg-[#ffffff] p-1.5">
              <QRCodeSVG value={url} size={84} level="M" aria-label="QR code for the invite link" />
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-bold">Scan to join</p>
              <p className="truncate font-mono text-[12px] text-white/60" data-testid="invite-sheet-url">
                {url.replace(/^https?:\/\//, '')}
              </p>
              <p aria-live="polite" className="text-[12px] text-white/55 empty:hidden">
                {copied === 'failed' ? 'Couldn’t copy. Press and hold the link to copy it.' : ''}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * "Text me a reminder for the draft" (owner, 2026-11-28, as Sleeper's Draft tab has). Per league, per manager: the
 * day-before and hour-before draft reminder also arrives as a text. Needs a verified phone with text consent.
 */
function DraftReminderText({ leagueId }: { leagueId: string }) {
  const [state, setState] = useState<{ enabled: boolean; phoneReady: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft-reminder-text`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean; phoneReady?: boolean } | null) => {
        if (!cancelled && d) setState({ enabled: Boolean(d.enabled), phoneReady: Boolean(d.phoneReady) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [leagueId])
  if (!state) return null
  const toggle = async (enabled: boolean) => {
    setSaving(true)
    setState((s) => (s ? { ...s, enabled } : s))
    try {
      const r = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft-reminder-text`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      })
      if (!r.ok) setState((s) => (s ? { ...s, enabled: !enabled } : s))
    } catch {
      setState((s) => (s ? { ...s, enabled: !enabled } : s))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="mt-1 px-1" data-testid="predraft-text-reminder">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-white/85">
        <input
          type="checkbox"
          // A real checkbox (polish pass, 2026-12-02): rounded-full drew a bare white dot that read as nothing.
          className="h-5 w-5 shrink-0 rounded border-white/30 accent-[#ff3d81]"
          checked={state.enabled}
          disabled={saving}
          onChange={(e) => void toggle(e.target.checked)}
          data-testid="predraft-text-reminder-toggle"
        />
        Text me a reminder for the draft
      </label>
      {state.enabled && !state.phoneReady ? (
        <p className="pl-8 text-xs text-white/55" data-testid="predraft-text-reminder-phone">
          Add and verify your phone in{' '}
          <Link href="/settings?tab=notifications" className="text-[#ff8fb8] underline underline-offset-2">
            notification settings
          </Link>{' '}
          to get the text.
        </p>
      ) : null}
    </div>
  )
}

/** The rows Sleeper's pre-draft "League Settings" card shows, from the Settings tab's own builders (same values). */
const LEAGUE_ROW_KEYS = new Set(['scoring', 'reviewTime', 'pickTrading', 'irSlots', 'clearAfter', 'hours'])

type DraftHomeSettings = {
  rows: Array<{ key: string; label: string; value: string }>
  scoring: HubScoringCategory[]
  /** Stat keys whose points the commissioner changed from the league's preset. */
  changed: Set<string>
}

/**
 * League and scoring settings for the Draft tab (owner, 2026-11-28: "draft page should show more info … sports
 * specific and represent the scoring settings the commish sets if changed"). One read of GET /api/league/settings,
 * the same payload the Settings tab builds from, so the two can never disagree. Scoring is grouped by the sport's
 * own categories; a value the commissioner changed is highlighted.
 */
function useDraftHomeSettings(leagueId: string, teamCount: number): DraftHomeSettings | null {
  const [out, setOut] = useState<DraftHomeSettings | null>(null)
  useEffect(() => {
    const ac = new AbortController()
    fetch(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include', cache: 'no-store', signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((p: HubSettingsPayload | null) => {
        if (!p || ac.signal.aborted) return
        const l = (p.league ?? {}) as Record<string, unknown>
        const kind = resolveHubKind({ leagueType: l.leagueType as string | null, leagueVariant: l.leagueVariant as string | null, settings: l.settings, isDynasty: l.isDynasty as boolean | null })
        const groups = [...buildGeneralGroups(p, kind), ...buildWaiverGroups(p, kind)]
        const rows = groups
          .flatMap((g) => g.rows)
          .filter((r) => !r.indent && LEAGUE_ROW_KEYS.has(r.key) && r.value)
          .map((r) => ({ key: r.key, label: r.label, value: String(r.value) }))
        const playoffs = fitPlayoffFormatToLeague(readPlayoffFormat(l.settings, (l.playoffStartWeek as number | null) ?? null, null), teamCount)
        if (playoffs.teams) {
          rows.unshift({ key: 'playoffs', label: 'Playoffs', value: `${playoffs.teams} teams${playoffs.startWeek ? `, starts week ${playoffs.startWeek}` : ''}` })
        }
        const rules = p.scoringConfig?.rules ?? []
        setOut({
          rows,
          scoring: groupScoringRules(rules, (l.sport as string | null) ?? null),
          changed: new Set(rules.filter((r) => r.isOverridden).map((r) => r.statKey)),
        })
      })
      .catch(() => {})
    return () => ac.abort()
  }, [leagueId, teamCount])
  return out
}

/** The page's one main button: white on #d6105a is 5.2:1 in both modes; `!` beats `.nl-workspace a { color: inherit }`. */
const mainButton =
  'flex min-h-[52px] w-full touch-manipulation items-center justify-center gap-2 rounded-2xl bg-[#d6105a] text-[17px] font-bold !text-[#ffffff] transition hover:bg-[#e11d74] active:scale-[0.99]'
const ghostButton =
  'flex min-h-12 w-full touch-manipulation items-center justify-center gap-2 rounded-2xl border border-white/20 text-[15px] font-semibold text-white/90 transition hover:border-white/40'

/** "2h 14m", "3 days" — how long until the draft; null once it has started or with no time set. */
export function startsIn(iso: string | null, now: number = Date.now()): string | null {
  if (!iso) return null
  const at = new Date(iso).getTime()
  if (!Number.isFinite(at) || at <= now) return null
  const mins = Math.round((at - now) / 60_000)
  if (mins < 60) return `${Math.max(1, mins)}m`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `${hours}h ${mins % 60}m`
  return `${Math.round(hours / 24)} days`
}

/** "90 sec a pick", "2 min a pick", "no pick clock" — the clock as it reads inside a sentence. */
function clockPhrase(seconds: number | null): string {
  if (seconds == null) return 'clock not set'
  if (seconds <= 0) return 'no pick clock'
  return timerLabel(seconds).replace(' per pick', ' a pick')
}

/**
 * Which doors this commissioner opened, per league, in this browser (simplify rule 4: more is opt-in, and it stays
 * open next time). A door opened by code is never saved — only a tap goes through `toggle`.
 */
function useDoorMemory(key: string) {
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown
      setOpen(new Set(Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : []))
    } catch {
      setOpen(new Set())
    }
  }, [key])
  const toggle = (id: string, isOpen: boolean) =>
    setOpen((prev) => {
      if (prev.has(id) === isOpen) return prev
      const next = new Set(prev)
      if (isOpen) next.add(id)
      else next.delete(id)
      try {
        window.localStorage.setItem(key, JSON.stringify([...next]))
      } catch {
        /* private mode — the door still works, it just isn't remembered */
      }
      return next
    })
  return [open, toggle] as const
}

function Door({ id, title, open, onToggle, children }: { id: string; title: string; open: boolean; onToggle: (id: string, open: boolean) => void; children: React.ReactNode }) {
  return (
    <details
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open
        if (now !== open) onToggle(id, now)
      }}
      className="af-predraft-door border-t border-white/[0.08]"
      data-testid={`predraft-door-${id}`}
    >
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-semibold text-white/90 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{title}</span>
        <span aria-hidden className="text-lg text-white/50">{open ? '−' : '+'}</span>
      </summary>
      <div className="space-y-4 pb-5">{children}</div>
    </details>
  )
}

/**
 * THE pre-draft Draft tab, built from the league page mockup the owner approved on 2026-12-05
 * (artifact "Phase 4: League page mockup", boards 1 and 2). One job for each moment, said in the headline:
 *
 *   Fill your league — seats are open and no draft time is set. One main button: Share invite link.
 *   Draft day        — every seat is filled, or a draft time is set. One main button: Enter draft room.
 *
 * "Enter draft room" does not show while the league is filling with no time set (owner, 2026-12-05, question 3).
 * The team count is said once ("1 of 12 joined"); the seats, the draft, the league settings and fine-tuning sit
 * behind doors that stay open for the person who opened them.
 */
export function PredraftDraftHome(props: PredraftDraftHomeProps) {
  const { leagueId, leagueName, sport, teamCount, teams, isCommissioner, onOpenSettings } = props
  const filled = teams.filter((t) => t.filled).length
  const openSeats = Math.max(0, teamCount - filled)
  // The inviter's referral code rides on the link, so a friend who signs up through it is credited.
  const inviteUrl = withReferralCode(props.inviteUrl, referralCodeOf(useMyReferralLink(Boolean(props.inviteUrl))))
  const date = draftDateLabel(props.draftDateIso)
  const mockHref = `/mock-draft?leagueId=${encodeURIComponent(leagueId)}&sport=${encodeURIComponent(String(sport).toLowerCase())}`
  const canInvite = Boolean(props.inviteUrl) && openSeats > 0
  const draftDay = openSeats === 0 || Boolean(date)
  const [clock, setClock] = useState<number | null>(null)
  useEffect(() => {
    if (!props.draftDateIso) return
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [props.draftDateIso])
  const countdown = clock === null ? null : startsIn(props.draftDateIso, clock)
  const [doors, toggleDoor] = useDoorMemory(`af-predraft-doors:${leagueId}`)

  // Roster positions come from the commissioner route; a member who cannot read it just doesn't see the row.
  const [roster, setRoster] = useState<string | null>(null)
  // Scoring opens on the commissioner's changes only; "Show all" lists the rest.
  const [allScoring, setAllScoring] = useState(false)
  const leagueSettings = useDraftHomeSettings(leagueId, teamCount)
  const paidIds = usePaidTeamIds(leagueId)
  useEffect(() => {
    const ac = new AbortController()
    fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/roster-settings`, { credentials: 'include', signal: ac.signal, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { config?: { slots?: Record<string, number> } } | null) => {
        const slots = d?.config?.slots
        if (!ac.signal.aborted && slots && typeof slots === 'object' && Object.keys(slots).length) setRoster(formatRosterSummary(slots))
      })
      .catch(() => {})
    return () => ac.abort()
  }, [leagueId])

  // Seats in draft order; an empty seat still gets a row, so the list reads as N places to fill.
  const ordered = [...teams].sort((a, b) => (a.draftPosition ?? 999) - (b.draftPosition ?? 999))
  const rows: (PredraftTeamRow | null)[] = ordered.slice(0, Math.max(teamCount, ordered.length))
  while (rows.length < teamCount) rows.push(null)

  const facts = [
    { icon: LayoutGrid, label: props.draftTypeLabel },
    { icon: Timer, label: timerLabel(props.timerSeconds) },
    { icon: CalendarClock, label: `${props.rounds} rounds` },
  ]
  const draftSummary = `Draft: ${[props.draftTypeLabel ? props.draftTypeLabel.toLowerCase() : null, `${props.rounds} rounds`, clockPhrase(props.timerSeconds)].filter(Boolean).join(', ')}`
  const sportLine = String(sport).toUpperCase()
  const joined = `${filled} of ${teamCount} joined`

  const share = canInvite ? (
    <ShareInvite
      url={inviteUrl}
      leagueName={leagueName}
      sport={sport}
      primary={!draftDay}
      // The card a friend sees on /join, built from what this tab already knows.
      card={{
        format: props.scoringLabel ?? '',
        teamCount,
        teamsFilled: filled,
        commissioner: null,
        logoUrl: null,
        draft: { status: props.draftDateIso ? 'scheduled' : 'unscheduled', at: props.draftDateIso, type: props.draftTypeLabel || null, rounds: props.rounds || null },
      }}
    />
  ) : null

  const pickTime =
    isCommissioner && !date ? (
      <p className="text-center text-[13px] text-white/60">
        Next:{' '}
        <button type="button" onClick={() => onOpenSettings('draft')} className="inline-flex min-h-11 touch-manipulation items-center font-semibold text-[#ff8fb8] hover:text-[#ffb8d1]" data-testid="predraft-set-draft-time">
          pick a draft time
        </button>
        . We&rsquo;ll remind everyone.
      </p>
    ) : null

  const seatsDoor = (
    <Door key="seats" id="seats" title={`See the ${teamCount} seats`} open={doors.has('seats')} onToggle={toggleDoor}>
      <section aria-label="Teams" data-testid="predraft-teams">
        <p className="text-sm text-white/60">{openSeats > 0 ? `Invite ${openSeats} more ${openSeats === 1 ? 'friend' : 'friends'}` : 'Every seat is filled'}</p>
        <ol className={`${card} mt-3 divide-y divide-white/[0.06] overflow-hidden`}>
          {rows.map((team, i) => (
            <li key={team?.id ?? `open-${i}`} className="flex min-h-14 items-center gap-3 px-4 py-2" data-testid={team?.filled ? 'predraft-team-filled' : 'predraft-team-open'}>
              <span className="w-5 shrink-0 text-center text-sm font-bold tabular-nums text-white/55">{i + 1}</span>
              <span className="relative inline-flex shrink-0">
                {team?.filled && team.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={team.avatarUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${team?.filled ? 'bg-[#ff3d81]/20 text-[#ffb8d1]' : 'bg-white/[0.06] text-white/35'}`}>
                    <UserRound className="h-4 w-4" aria-hidden />
                  </span>
                )}
                {team?.id && paidIds.has(team.id) ? (
                  <span className="absolute -left-1 -top-1 grid h-4 w-4 place-items-center rounded-full border-2 border-[#0b1020] bg-[#16a34a] text-[11px] font-extrabold leading-none text-white" title="Dues paid" aria-label="Dues paid" data-testid="paid-badge">P</span>
                ) : null}
              </span>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-[15px] font-semibold ${team?.filled ? 'text-white' : 'text-white/55'}`}>{team?.filled ? team.teamName || team.ownerName : 'Open seat'}</p>
                {team?.filled && team.ownerName && team.ownerName !== team.teamName ? <p className="truncate text-xs text-white/55">{team.ownerName}</p> : null}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </Door>
  )

  const draftDoor = (
    <Door key="draft" id="draft" title={draftSummary} open={doors.has('draft')} onToggle={toggleDoor}>
      <section aria-label="Draft" data-testid="predraft-draft-facts" className="af-predraft-facts">
        <div className={`${card} grid grid-cols-2 gap-x-3 gap-y-4 p-4`}>
          {facts.map(({ icon: Icon, label }) => (
            <div key={label} className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/80">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="truncate text-[15px] text-white/90">{label}</span>
            </div>
          ))}
        </div>
      </section>
      <p className="text-sm text-white/60" data-testid="predraft-draft-when">{date ? `Drafts ${date}` : 'Draft time has not been set'}</p>
      {isCommissioner ? (
        <button type="button" onClick={() => onOpenSettings('draft')} className={editLink} data-testid="predraft-open-draft-settings">
          {date ? 'Change the draft' : 'Set a draft time or change the draft'}
        </button>
      ) : null}
      <DraftReminderText leagueId={leagueId} />
      {props.extra}
    </Door>
  )

  const settingsDoor = (
    <Door key="settings" id="settings" title="League settings and scoring" open={doors.has('settings')} onToggle={toggleDoor}>
      <section aria-label="League settings" data-testid="predraft-league-settings">
        <dl className={`${card} space-y-4 p-4`}>
          {props.scoringLabel ? (
            <div>
              <dt className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.12em] text-white/55">
                <Trophy className="h-3.5 w-3.5" aria-hidden /> Scoring
              </dt>
              <dd className="mt-1 text-[15px] text-white">{props.scoringLabel}</dd>
            </div>
          ) : null}
          {roster ? (
            <div>
              <dt className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.12em] text-white/55">
                <Settings2 className="h-3.5 w-3.5" aria-hidden /> Roster
              </dt>
              <dd className="mt-1 text-[15px] leading-relaxed text-white" data-testid="predraft-roster">{roster}</dd>
            </div>
          ) : null}
          {(leagueSettings?.rows ?? []).filter((r) => r.key !== 'scoring' || !props.scoringLabel).map((r) => (
            <div key={r.key} className="flex items-baseline justify-between gap-3 border-t border-white/[0.06] pt-3" data-testid={`predraft-setting-${r.key}`}>
              <dt className="text-[13px] text-white/60">{r.label}</dt>
              <dd className="text-right text-[14px] font-semibold text-white">{r.value}</dd>
            </div>
          ))}
        </dl>
        {isCommissioner ? (
          <button type="button" onClick={() => onOpenSettings(null)} className={editLink} data-testid="predraft-open-league-settings">
            Edit league settings
          </button>
        ) : null}
      </section>

      {leagueSettings?.scoring.length ? (
        <section aria-label="Scoring settings" data-testid="predraft-scoring">
          <p className="text-sm text-white/60">{leagueSettings.changed.size ? 'Highlighted values were changed by the commissioner.' : 'Standard scoring for this league type.'}</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2 [&>*]:self-start">
            {leagueSettings.scoring
              .map((cat) => ({ ...cat, rows: allScoring ? cat.rows : cat.rows.filter((row) => leagueSettings.changed.has(row.key)) }))
              .filter((cat) => cat.rows.length)
              .map((cat) => (
                <div key={cat.key} className={`${card} overflow-hidden`}>
                  <h3 className="border-b border-white/[0.06] bg-white/[0.03] px-4 py-2 text-[12px] font-bold uppercase tracking-[0.12em] text-white/60">{cat.label}</h3>
                  <dl className="divide-y divide-white/[0.06]">
                    {cat.rows.map((row) => {
                      const custom = leagueSettings.changed.has(row.key)
                      return (
                        <div key={row.key} className="flex items-baseline justify-between gap-3 px-4 py-2.5" data-testid={`predraft-score-${row.key}`} data-custom={custom || undefined}>
                          <dt className={`text-[14px] ${custom ? 'font-semibold text-[#ff8fb8]' : 'text-white/80'}`}>{row.label}</dt>
                          <dd className="text-right">
                            <span className={`text-[14px] font-semibold ${custom ? 'text-[#ff8fb8]' : (row.points ?? 0) < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>{row.value}</span>
                            {row.perUnit ? <span className="block text-[12px] text-white/55">{row.perUnit}</span> : null}
                          </dd>
                        </div>
                      )
                    })}
                  </dl>
                </div>
              ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setAllScoring((v) => !v)}
              aria-expanded={allScoring}
              className="min-h-11 rounded-xl border border-white/10 bg-white/[0.03] px-4 text-[14px] font-semibold text-white/85 hover:border-white/25"
              data-testid="predraft-scoring-toggle"
            >
              {allScoring ? 'Show fewer' : leagueSettings.changed.size ? `Show all ${leagueSettings.scoring.reduce((n, c) => n + c.rows.length, 0)} scoring values` : 'Show scoring values'}
            </button>
            {isCommissioner ? (
              <button type="button" onClick={() => onOpenSettings('scoring')} className={editLink} data-testid="predraft-open-scoring">
                Edit scoring
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </Door>
  )

  const fineTuneDoor =
    isCommissioner && props.onFineTune ? (
      <Door key="finetune" id="finetune" title="Fine-tune scoring and rosters" open={doors.has('finetune')} onToggle={toggleDoor}>
        <FineTuneDoor onOpen={props.onFineTune} />
      </Door>
    ) : null

  return (
    <div className="af-predraft mx-auto w-full max-w-2xl space-y-6 pb-8" data-testid="predraft-draft-home" data-moment={draftDay ? 'draft-day' : 'fill'}>
      <header className="space-y-2">
        <p className="text-[13px] font-medium text-white/60" data-testid="predraft-eyebrow">
          {draftDay ? `${sportLine} · ${joined}` : `${sportLine} · ${date ? `drafts ${date}` : 'draft not scheduled'}`}
        </p>
        <h1 className="font-[family-name:var(--font-display,inherit)] text-[32px] font-bold leading-[1.1] text-white" data-testid="predraft-headline">
          {draftDay ? 'Draft day' : 'Fill your league'}
        </h1>
        <p className="text-base leading-relaxed text-white/75" data-testid="predraft-joined">
          {draftDay
            ? date
              ? `${date}.`
              : 'The draft time is not set yet.'
            : canInvite
              ? `${joined}. Send the link to your group chat. Anyone who opens it can join in one tap.`
              : `${joined}. The commissioner is inviting the rest.`}
        </p>
      </header>

      {!draftDay ? (
        <div className="flex gap-[5px]" role="img" aria-label={`${filled} of ${teamCount} seats filled`} data-testid="predraft-seat-bar">
          {rows.map((team, i) => (
            <span key={team?.id ?? `bar-${i}`} className={`h-2 flex-1 rounded ${team?.filled ? 'bg-[#e11d74]' : 'bg-[color:var(--border-strong,rgba(255,255,255,0.14))]'}`} />
          ))}
        </div>
      ) : countdown ? (
        <div className={`${card} flex items-center justify-between px-5 py-4`} data-testid="predraft-countdown">
          <div>
            <p className="text-[13px] font-medium text-white/60">Starts in</p>
            <p className="text-[28px] font-bold leading-tight text-white">{countdown}</p>
          </div>
        </div>
      ) : null}

      <div className="space-y-3">
        {draftDay ? (
          <Link href={`/league/${leagueId}/draft`} className={mainButton} data-testid="predraft-open-draft-room">
            Enter draft room
          </Link>
        ) : null}
        {share}
        {pickTime}
      </div>

      <div className="border-b border-white/[0.08]">{draftDay ? [draftDoor, seatsDoor, settingsDoor, fineTuneDoor] : [seatsDoor, draftDoor, fineTuneDoor, settingsDoor]}</div>

      <Link href={mockHref} className="mx-auto flex min-h-11 w-fit touch-manipulation items-center justify-center text-center text-[15px] font-semibold text-[#ff8fb8] hover:text-[#ffb8d1]" data-testid="predraft-start-mock-draft">
        Practice with a mock draft
      </Link>
    </div>
  )
}
