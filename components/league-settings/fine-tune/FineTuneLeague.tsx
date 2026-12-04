'use client'

import '@/components/core-app/af-core.css'
import '@/components/league-settings/home/league-settings-home.css'

/**
 * "Fine-tune your league" — opened from the Draft tab's "Want to fine-tune it?" door, for a commissioner,
 * until the draft. Approved mockup: artifacts/simplify-phase2 screens 6 and 6a (owner, 2026-12-03).
 *
 * One list of topics with their current answer, and one screen per topic. Draft, Teams, Waivers and
 * Playoffs are short forms that save through the same endpoints League Settings uses; Scoring and Roster
 * open their existing editors on a screen of their own. Every short form links to the full editor
 * ("More … options") for everything it leaves out. Nothing here adds a rule: the servers decide, and a
 * refusal is shown under the Save button in the server's own words.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { useLeagueSettingsHomeSections } from '@/components/league-settings/home/useLeagueSettingsHomeSections'
import { SettingsSaveScope, confirmDiscardIfDirty, useSaveScopeHandleRef } from '@/components/league-settings/home/SettingsSaveScope'
import { LEAVE_WITHOUT_SAVING, clearFineTuneUnsavedCheck, setFineTuneUnsavedCheck } from '@/lib/league-settings-home/fineTuneUnsaved'
import { InlineSettingsEditor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { recordSavedLeagueOverrides } from '@/lib/league-settings/savedLeagueOverrides'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { LEAGUE_FINE_TUNE } from '@/lib/analytics/eventNames'
import { timeZoneShortName, utcToWallClock, wallClockToUtc } from '@/lib/timezone'
import {
  DRAFT_ORDER_HINT,
  DRAFT_ORDER_LABEL,
  WAIVER_CHOICES,
  WAIVER_LABEL,
  buildFineTuneTopics,
  draftOrderChoices,
  draftOrderLabel,
  pickClockLabel,
  pickClockSteps,
  playoffTeamChoices,
  teamCountChoices,
  MIN_TEAMS_OFFERED,
  type DraftOrderChoice,
  type FineTuneDraft,
  type FineTuneTopicId,
  type WaiverChoice,
} from '@/lib/league-settings-home/fineTuneTopics'

type Screen = 'list' | FineTuneTopicId | { more: SettingsSubPageId; title: string; back: FineTuneTopicId | 'list' }

const SUB: Record<FineTuneTopicId, string> = {
  draft: 'How and when your league picks players.',
  teams: 'Sets the draft order and the schedule.',
  scoring: 'How players earn points.',
  roster: 'Which positions each team starts, and how many on the bench.',
  waivers: 'How free agents get claimed during the season.',
  playoffs: 'How many teams play for the title.',
}

const TITLE: Record<FineTuneTopicId, string> = {
  draft: 'Draft',
  teams: 'Teams',
  scoring: 'Scoring',
  roster: 'Roster',
  waivers: 'Waivers',
  playoffs: 'Playoffs',
}

/** The full editor behind each topic. */
const FULL_EDITOR: Record<FineTuneTopicId, SettingsSubPageId> = {
  draft: 'draft',
  teams: 'general',
  scoring: 'scoring',
  roster: 'roster',
  waivers: 'waivers',
  playoffs: 'playoffs',
}

type Json = Record<string, unknown>

const announceSaved = (leagueId: string) => window.dispatchEvent(new CustomEvent('af:league-settings-saved', { detail: { leagueId } }))

/** PATCH /api/leagues/:id/settings `{ section, updates }` — the save path the settings tabs use. Returns the refusal, or null. */
async function saveSection(leagueId: string, section: 'general' | 'waivers' | 'playoffs', updates: Json): Promise<string | null> {
  try {
    const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ section, updates }),
    })
    const data = (await res.json().catch(() => ({}))) as Json
    if (!res.ok) return typeof data.error === 'string' ? data.error : 'That did not save. Try again.'
    recordSavedLeagueOverrides(leagueId, updates)
    announceSaved(leagueId)
    return null
  } catch {
    return 'No connection. Try again.'
  }
}

/** PATCH /api/leagues/:id/draft/settings with only the fields that changed — the route applies each one it is sent. */
async function saveDraft(leagueId: string, body: Json): Promise<string | null> {
  try {
    const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as Json
    if (!res.ok) return typeof data.error === 'string' ? data.error : 'That did not save. Try again.'
    announceSaved(leagueId)
    return null
  } catch {
    return 'No connection. Try again.'
  }
}

export function FineTuneLeague({ ctx, onClose }: { ctx: SubPanelContext; onClose: () => void }) {
  const leagueId = ctx.league.id
  const { sections, effectiveLeague, reload } = useLeagueSettingsHomeSections(ctx)
  const [screen, setScreen] = useState<Screen>('list')
  const [draft, setDraft] = useState<FineTuneDraft | null>(null)
  /*
   * The draft settings could not be read. This used to fall through to snake / no date / 90s as if
   * they were the league's real settings, and a Save from that screen wrote them.
   */
  const [draftLoadFailed, setDraftLoadFailed] = useState(false)
  const [draftKey, setDraftKey] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  /*
   * The topic that was just saved. The list's value only changes once the reload lands, so for a moment the
   * old value showed and read as "it did not save". Its row says Saved, and screen readers hear it.
   */
  const [justSaved, setJustSaved] = useState<FineTuneTopicId | null>(null)
  useEffect(() => {
    if (!justSaved) return
    const t = window.setTimeout(() => setJustSaved(null), 6000)
    return () => window.clearTimeout(t)
  }, [justSaved])

  useEffect(() => {
    const ac = new AbortController()
    setDraftLoadFailed(false)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, { credentials: 'include', cache: 'no-store', signal: ac.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`draft settings ${r.status}`)
        return r.json()
      })
      .then((d: Json | null) => {
        if (ac.signal.aborted) return
        const cfg = ((d?.config as Json | undefined) ?? {}) as Json
        setDraft({
          type: typeof cfg.draft_type === 'string' ? cfg.draft_type : null,
          dateIso: typeof d?.draftDate === 'string' ? d.draftDate : null,
          timerSeconds: typeof cfg.timer_seconds === 'number' ? cfg.timer_seconds : null,
        })
      })
      .catch(() => {
        if (!ac.signal.aborted) setDraftLoadFailed(true)
      })
    return () => ac.abort()
  }, [leagueId, draftKey])

  const teams = effectiveLeague.teams ?? []
  const teamCount = Number(effectiveLeague.leagueSize ?? teams.length) || teams.length
  const joined = teams.filter((t) => Boolean(t.claimedByUserId)).length
  const topics = useMemo(
    () => buildFineTuneTopics({ sections, league: effectiveLeague, teamCount, draft, draftLoadFailed }),
    [sections, effectiveLeague, teamCount, draft, draftLoadFailed],
  )

  // Each screen starts at its top, with focus on its heading, so a phone never lands mid-page.
  const screenKey = typeof screen === 'string' ? screen : `more:${screen.more}`
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    root.scrollIntoView({ block: 'start' })
    root.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
    sendProductAnalyticsBeacon(LEAGUE_FINE_TUNE.SCREEN, { leagueId, screen: screenKey })
  }, [screenKey, leagueId])

  const backToList = useCallback(() => {
    reload()
    setScreen('list')
  }, [reload])
  const saved = useCallback(() => {
    if (typeof screen === 'string' && screen !== 'list') {
      sendProductAnalyticsBeacon(LEAGUE_FINE_TUNE.SAVED, { leagueId, topic: screen })
      setJustSaved(screen)
    }
    setDraftKey((k) => k + 1)
    backToList()
  }, [backToList, screen, leagueId])
  // Leaving an existing editor is not a save of its own (it saves from its own bar): refresh and go back.
  const refreshAndList = useCallback(() => {
    setDraftKey((k) => k + 1)
    backToList()
  }, [backToList])
  const openMore = (topic: FineTuneTopicId) => setScreen({ more: FULL_EDITOR[topic], title: TITLE[topic], back: topic })

  let body: ReactNode
  if (screen === 'list') {
    body = (
      <>
        <Header back={{ label: ctx.league.name?.trim() || 'League', onClick: onClose }} title="Fine-tune your league" sub="Change what you like. Everything else is ready to play." />
        <ul className="divide-y divide-[color:var(--border)] rounded-2xl border border-[color:var(--border-strong)] px-4" data-testid="fine-tune-topics">
          {topics.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-3.5" data-testid={`fine-tune-topic-${t.id}`}>
              <span className="min-w-0">
                <span className="block text-[14px] font-bold text-white/90">
                  {t.label}
                  {justSaved === t.id ? (
                    <span aria-hidden className="ml-2 text-[12px] font-bold text-[var(--accent,#22c55e)]" data-testid={`fine-tune-saved-${t.id}`}>
                      ✓ Saved
                    </span>
                  ) : null}
                </span>
                <span className={`block truncate text-[13px] ${t.pending ? 'text-white/35' : 'text-white/55'}`} data-testid={`fine-tune-value-${t.id}`}>
                  {t.value}
                </span>
              </span>
              <button
                type="button"
                className="min-h-11 shrink-0 rounded-lg px-2 text-[14px] font-bold text-[var(--accent,#22c55e)] hover:underline active:opacity-70"
                onClick={() => {
                  setJustSaved(null)
                  setScreen(t.id)
                }}
                aria-label={`Change ${t.label.toLowerCase()}`}
                data-testid={`fine-tune-change-${t.id}`}
              >
                Change
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="nl-button nl-primary mt-5 w-full" style={TAP} onClick={onClose} data-testid="fine-tune-done">
          Done
        </button>
      </>
    )
  } else if (typeof screen === 'object') {
    body = (
      <EditorScreen
        ctx={ctx}
        panel={screen.more}
        title={screen.title}
        backLabel={screen.back === 'list' ? 'Fine-tune' : TITLE[screen.back]}
        onBack={() => (screen.back === 'list' ? backToList() : setScreen(screen.back))}
        onDone={refreshAndList}
      />
    )
  } else if (screen === 'scoring' || screen === 'roster') {
    body = <EditorScreen ctx={ctx} panel={FULL_EDITOR[screen]} title={TITLE[screen]} sub={SUB[screen]} backLabel="Fine-tune" onBack={backToList} onDone={refreshAndList} />
  } else if (screen === 'draft') {
    body = draft ? (
      <DraftScreen
        leagueId={leagueId}
        league={effectiveLeague}
        draft={draft}
        onBack={backToList}
        onSaved={saved}
        onMore={() => openMore('draft')}
      />
    ) : draftLoadFailed ? (
      <>
        <Header back={{ label: 'Fine-tune', onClick: backToList }} title="Draft" sub={SUB.draft} />
        <div role="alert" data-testid="fine-tune-draft-load-failed">
          <p className="text-[14px] text-white/80">We couldn&apos;t load your draft settings, so nothing here can be changed yet.</p>
          {/* Inline, not min-h-11: .nl-button's own 40px min-height is unlayered and beats Tailwind above 767px. */}
          <button type="button" className="nl-button mt-4" style={{ minHeight: 44 }} onClick={() => setDraftKey((k) => k + 1)} data-testid="fine-tune-draft-retry">
            Try again
          </button>
        </div>
      </>
    ) : (
      <p className="text-[13px] text-white/45">Loading…</p>
    )
  } else if (screen === 'teams') {
    body = <TeamsScreen leagueId={leagueId} current={teamCount} joined={joined} onBack={backToList} onSaved={saved} onMore={() => openMore('teams')} />
  } else if (screen === 'waivers') {
    body = (
      <WaiversScreen
        leagueId={leagueId}
        type={String(effectiveLeague.waiverType ?? 'rolling').toLowerCase()}
        budget={Number(effectiveLeague.waiverBudget ?? 100)}
        onBack={backToList}
        onSaved={saved}
        onMore={() => openMore('waivers')}
      />
    )
  } else {
    body = (
      <PlayoffsScreen
        leagueId={leagueId}
        teamCount={teamCount}
        current={effectiveLeague.playoffTeams ?? 6}
        onBack={backToList}
        onSaved={saved}
        onMore={() => openMore('playoffs')}
      />
    )
  }

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-[560px] scroll-mt-20 py-2" data-testid="fine-tune" data-screen={screenKey}>
      {/* Always mounted, so the announcement is a change to an existing live region (read reliably). */}
      <p role="status" className="sr-only" data-testid="fine-tune-status">
        {justSaved ? `${TITLE[justSaved]} saved` : ''}
      </p>
      {body}
    </div>
  )
}

/**
 * Registers this screen's unsaved edits (the league tabs ask before switching) and returns a guarded way out:
 * Back and "More … options" ask before dropping a change, as the full editors already did.
 */
function useLeaveGuard(dirty: boolean) {
  const latest = useRef(dirty)
  latest.current = dirty
  useEffect(() => {
    const check = () => latest.current
    setFineTuneUnsavedCheck(check)
    return () => clearFineTuneUnsavedCheck(check)
  }, [])
  return useCallback((then: () => void) => {
    if (!latest.current || window.confirm(LEAVE_WITHOUT_SAVING)) then()
  }, [])
}

function Header({ back, title, sub }: { back: { label: string; onClick: () => void }; title: string; sub?: string }) {
  return (
    <div className="mb-5">
      <button type="button" className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-white/55 hover:text-white/85" onClick={back.onClick} data-testid="fine-tune-back">
        <span aria-hidden>←</span> {back.label}
      </button>
      <h1 tabIndex={-1} className="text-[26px] font-extrabold leading-tight text-white outline-none">
        {title}
      </h1>
      {sub ? <p className="mt-1.5 text-[14px] text-white/55">{sub}</p> : null}
    </div>
  )
}

function SaveRow({ busy, error, onSave, onMore, moreLabel, disabled }: { busy: boolean; error: string | null; onSave: () => void; onMore: () => void; moreLabel: string; disabled?: boolean }) {
  return (
    <div className="mt-6">
      <button type="button" className="nl-button nl-primary w-full" style={TAP} onClick={onSave} disabled={busy || disabled} data-testid="fine-tune-save">
        {busy ? 'Saving…' : 'Save'}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] font-semibold text-[color:var(--color-danger)]" data-testid="fine-tune-error">
          {error}
        </p>
      ) : null}
      <button type="button" className="mt-4 block w-full text-center text-[13px] font-semibold text-white/50 underline underline-offset-4 hover:text-white/80" onClick={onMore} data-testid="fine-tune-more">
        {moreLabel}
      </button>
    </div>
  )
}

function Choice({ on, onClick, children, testId, className = '' }: { on: boolean; onClick: () => void; children: ReactNode; testId: string; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={`min-h-11 rounded-xl border px-3 py-2.5 text-[14px] font-bold transition active:scale-[0.98] ${
        on ? 'border-[var(--accent,#22c55e)] bg-[var(--accent,#22c55e)]/10 text-white' : 'border-[color:var(--border-strong)] text-white/70 hover:bg-[color:var(--surface-hover)]'
      } ${className}`}
    >
      {children}
    </button>
  )
}

// `.nl-button` sets min-height: 40px outside any layer, which beats Tailwind's min-h-11 from 768px up.
const TAP = { minHeight: 44 } as const
const fieldLabel = 'mb-2 block text-[13px] font-bold text-white/85'
// Global tokens (set on <html> for both modes): a white outline vanishes on a light page.
const inputClass = 'w-full rounded-xl border border-[color:var(--border-strong)] bg-[color:var(--surface-inset)] px-3.5 py-3 text-[15px] text-white outline-none focus:border-[var(--accent,#22c55e)]'

function DraftScreen({
  leagueId,
  league,
  draft,
  onBack,
  onSaved,
  onMore,
}: {
  leagueId: string
  league: { leagueType?: string | null; leagueVariant?: string | null; timezone?: string | null }
  draft: FineTuneDraft
  onBack: () => void
  onSaved: () => void
  onMore: () => void
}) {
  const choices = useMemo(() => draftOrderChoices(league), [league])
  const currentType = String(draft.type ?? 'snake').toLowerCase()
  const typeEditable = (choices as string[]).includes(currentType)
  const [type, setType] = useState(currentType)
  const wall = useMemo(() => (draft.dateIso ? utcToWallClock(draft.dateIso, league.timezone) : null), [draft.dateIso, league.timezone])
  const [date, setDate] = useState(wall?.date ?? '')
  const [time, setTime] = useState(wall?.time ?? '')
  const steps = useMemo(() => pickClockSteps(draft.timerSeconds), [draft.timerSeconds])
  const startIdx = Math.max(0, steps.indexOf(draft.timerSeconds ?? 90) >= 0 ? steps.indexOf(draft.timerSeconds ?? 90) : steps.indexOf(90))
  const [clockIdx, setClockIdx] = useState(startIdx)
  /*
   * The slider has no "no clock" stop, so a league without one opens at 90s — and Save sent that 90s
   * whatever was changed, giving a no-clock league a pick clock nobody chose. Only a clock the person
   * moved is ever sent, and until then the label says what is really set.
   */
  const [clockTouched, setClockTouched] = useState(false)
  const noClockYet = !clockTouched && draft.timerSeconds == null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dateError, setDateError] = useState<string | null>(null)
  const zone = timeZoneShortName(league.timezone)
  const dirty =
    (typeEditable && type !== currentType) ||
    (clockTouched && steps[clockIdx] !== draft.timerSeconds) ||
    date !== (wall?.date ?? '') ||
    time !== (wall?.time ?? '')
  const leave = useLeaveGuard(dirty)

  const save = async () => {
    setError(null)
    setDateError(null)
    const body: Json = {}
    if (typeEditable && type !== currentType) {
      body.draft_type = type
      body.snake_or_linear = type
      body.pick_order_rules = type
    }
    const seconds = steps[clockIdx]
    if (clockTouched && seconds != null && seconds !== draft.timerSeconds) body.timer_seconds = seconds
    const dateChanged = date !== (wall?.date ?? '') || time !== (wall?.time ?? '')
    if (dateChanged) {
      if (!date) body.draftDate = null
      else {
        const at = wallClockToUtc(date, time || '19:30', league.timezone)
        if (!at) {
          setDateError('Pick a real date and time.')
          return
        }
        if (at.getTime() < Date.now()) {
          setDateError('Pick a time that has not happened yet.')
          return
        }
        body.draftDate = at.toISOString()
      }
    }
    if (Object.keys(body).length === 0) {
      onBack()
      return
    }
    setBusy(true)
    const refused = await saveDraft(leagueId, body)
    setBusy(false)
    if (refused) setError(refused)
    else onSaved()
  }

  return (
    <>
      <Header back={{ label: 'Fine-tune', onClick: () => leave(onBack) }} title="Draft" sub={SUB.draft} />
      <div className="mb-5">
        <span className={fieldLabel}>Draft order</span>
        {typeEditable ? (
          <>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${choices.length}, minmax(0, 1fr))` }} role="group" aria-label="Draft order">
              {choices.map((c) => (
                <Choice key={c} on={type === c} onClick={() => setType(c)} testId={`fine-tune-draft-${c}`}>
                  {DRAFT_ORDER_LABEL[c]}
                </Choice>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-white/50" data-testid="fine-tune-draft-hint">
              {DRAFT_ORDER_HINT[type as DraftOrderChoice]}
            </p>
          </>
        ) : (
          <p className="text-[14px] text-white/70" data-testid="fine-tune-draft-fixed">
            {draftOrderLabel(currentType)}. Change it under more draft options.
          </p>
        )}
      </div>
      <div className="mb-5">
        <span className={fieldLabel} id="fine-tune-draft-when">
          Date and time
        </span>
        {/* Stacked on the narrowest covers (the 280px Fold): side by side, the time box ran past the edge. */}
        <div className="grid grid-cols-1 gap-2 min-[340px]:grid-cols-[1.3fr_1fr] [&>input]:min-w-0" role="group" aria-labelledby="fine-tune-draft-when">
          <input
            type="date"
            className={inputClass}
            value={date}
            onChange={(e) => {
              setDate(e.target.value)
              setDateError(null)
            }}
            aria-label="Draft date"
            aria-invalid={dateError ? true : undefined}
            aria-describedby={dateError ? 'fine-tune-draft-date-error' : undefined}
            data-testid="fine-tune-draft-date"
          />
          <input
            type="time"
            className={inputClass}
            value={time}
            onChange={(e) => {
              setTime(e.target.value)
              setDateError(null)
            }}
            aria-label="Draft time"
            aria-invalid={dateError ? true : undefined}
            aria-describedby={dateError ? 'fine-tune-draft-date-error' : undefined}
            data-testid="fine-tune-draft-time"
          />
        </div>
        {dateError ? (
          <p id="fine-tune-draft-date-error" role="alert" className="mt-2 text-[13px] font-semibold text-[color:var(--color-danger)]" data-testid="fine-tune-draft-date-error">
            {dateError}
          </p>
        ) : null}
        <p className="mt-2 text-[13px] text-white/50">
          {date ? `Times are ${zone}. Managers get a reminder before it starts.` : 'Leave it empty to pick a date once your league has joined.'}
        </p>
      </div>
      <div>
        <span className={fieldLabel}>Time per pick</span>
        <div className="flex items-center gap-4">
          <input
            type="range"
            min={0}
            max={steps.length - 1}
            value={clockIdx}
            onChange={(e) => {
              setClockIdx(Number(e.target.value))
              setClockTouched(true)
            }}
            className="min-w-0 flex-1 accent-[var(--accent,#22c55e)]"
            aria-label="Time per pick"
            aria-valuetext={noClockYet ? 'No clock' : pickClockLabel(steps[clockIdx])}
            data-testid="fine-tune-draft-clock"
          />
          <output className="w-[96px] shrink-0 text-right text-[14px] font-extrabold text-white" data-testid="fine-tune-draft-clock-value">
            {noClockYet ? 'No clock' : pickClockLabel(steps[clockIdx])}
          </output>
        </div>
        <p className="mt-2 text-[13px] text-white/50">Short clocks finish in one sitting. Hours per pick let your league draft over a few days.</p>
      </div>
      <SaveRow busy={busy} error={error} onSave={save} onMore={() => leave(onMore)} moreLabel="More draft options" />
    </>
  )
}

/**
 * Name the joined managers as a limit only when they ARE the limit. Live on 2026-12-03 a league with one
 * manager said "the league cannot go smaller than that" above a list starting at 4, which nobody had set.
 */
function teamsHint(joined: number): string {
  if (joined === 0) return 'Easiest to change before anyone joins.'
  const who = `${joined} ${joined === 1 ? 'manager has' : 'managers have'} joined`
  return joined > MIN_TEAMS_OFFERED ? `${who}, so the league cannot go smaller than that.` : `${who} so far.`
}

function TeamsScreen({ leagueId, current, joined, onBack, onSaved, onMore }: { leagueId: string; current: number; joined: number; onBack: () => void; onSaved: () => void; onMore: () => void }) {
  const choices = useMemo(() => teamCountChoices(current, joined), [current, joined])
  const [n, setN] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const leave = useLeaveGuard(n !== current)
  const save = async () => {
    if (n === current) return onBack()
    setBusy(true)
    setError(null)
    const refused = await saveSection(leagueId, 'general', { leagueSize: n })
    setBusy(false)
    if (refused) setError(refused)
    else onSaved()
  }
  return (
    <>
      <Header back={{ label: 'Fine-tune', onClick: () => leave(onBack) }} title="Teams" sub={SUB.teams} />
      <span className={fieldLabel}>How many teams?</span>
      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Number of teams">
        {choices.map((c) => (
          <Choice key={c} on={n === c} onClick={() => setN(c)} testId={`fine-tune-teams-${c}`}>
            {c}
          </Choice>
        ))}
      </div>
      <p className="mt-2 text-[13px] text-white/50" data-testid="fine-tune-teams-hint">
        {teamsHint(joined)}
      </p>
      <SaveRow busy={busy} error={error} onSave={save} onMore={() => leave(onMore)} moreLabel="More league options" />
    </>
  )
}

function WaiversScreen({ leagueId, type, budget, onBack, onSaved, onMore }: { leagueId: string; type: string; budget: number; onBack: () => void; onSaved: () => void; onMore: () => void }) {
  const known = (WAIVER_CHOICES as readonly string[]).includes(type)
  const [choice, setChoice] = useState<string>(type)
  const startAmount = String(Number.isFinite(budget) ? budget : 100)
  const [amount, setAmount] = useState(startAmount)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [budgetError, setBudgetError] = useState<string | null>(null)
  const leave = useLeaveGuard(choice !== type || (choice === 'faab' && amount !== startAmount))
  const save = async () => {
    setError(null)
    setBudgetError(null)
    const updates: Json = {}
    if (choice !== type) updates.waiverType = choice
    if (choice === 'faab') {
      const b = Number(amount)
      if (!Number.isInteger(b) || b < 1 || b > 10000) {
        setBudgetError('Use a whole-dollar budget from $1 to $10,000.')
        return
      }
      if (b !== budget || choice !== type) updates.waiverBudget = b
    }
    if (Object.keys(updates).length === 0) return onBack()
    setBusy(true)
    const refused = await saveSection(leagueId, 'waivers', updates)
    setBusy(false)
    if (refused) setError(refused)
    else onSaved()
  }
  return (
    <>
      <Header back={{ label: 'Fine-tune', onClick: () => leave(onBack) }} title="Waivers" sub={SUB.waivers} />
      <div className="grid gap-2" role="group" aria-label="How free agents get claimed">
        {(known ? WAIVER_CHOICES : ([type, ...WAIVER_CHOICES] as string[])).map((c) => {
          const [label, hint] = WAIVER_LABEL[c as WaiverChoice] ?? [c.replace(/_/g, ' '), 'Your current setting.']
          return (
            <Choice key={c} on={choice === c} onClick={() => setChoice(c)} testId={`fine-tune-waivers-${c}`} className="text-left">
              <span className="block">{label}</span>
              <span className="mt-0.5 block text-[12px] font-normal text-white/50">{hint}</span>
            </Choice>
          )
        })}
      </div>
      {choice === 'faab' ? (
        <label className="mt-5 block">
          <span className={fieldLabel}>Budget per team</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] text-white/50">$</span>
            <input
              inputMode="numeric"
              className={`${inputClass} pl-7`}
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value.replace(/[^\d]/g, ''))
                setBudgetError(null)
              }}
              aria-invalid={budgetError ? true : undefined}
              aria-describedby={budgetError ? 'fine-tune-waivers-budget-error' : undefined}
              data-testid="fine-tune-waivers-budget"
            />
          </div>
          {budgetError ? (
            <span id="fine-tune-waivers-budget-error" role="alert" className="mt-2 block text-[13px] font-semibold text-[color:var(--color-danger)]" data-testid="fine-tune-waivers-budget-error">
              {budgetError}
            </span>
          ) : null}
          <span className="mt-2 block text-[13px] text-white/50">Pretend money for bidding. Nobody pays anything.</span>
        </label>
      ) : null}
      <SaveRow busy={busy} error={error} onSave={save} onMore={() => leave(onMore)} moreLabel="More waiver options" />
    </>
  )
}

function PlayoffsScreen({ leagueId, teamCount, current, onBack, onSaved, onMore }: { leagueId: string; teamCount: number; current: number; onBack: () => void; onSaved: () => void; onMore: () => void }) {
  const choices = useMemo(() => playoffTeamChoices(teamCount, current), [teamCount, current])
  const [n, setN] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const leave = useLeaveGuard(n !== current)
  const save = async () => {
    if (n === current) return onBack()
    setBusy(true)
    setError(null)
    const refused = await saveSection(leagueId, 'playoffs', { playoffTeams: n })
    setBusy(false)
    if (refused) setError(refused)
    else onSaved()
  }
  return (
    <>
      <Header back={{ label: 'Fine-tune', onClick: () => leave(onBack) }} title="Playoffs" sub={SUB.playoffs} />
      <span className={fieldLabel}>Teams in the playoffs</span>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Teams in the playoffs">
        {choices.map((c) => (
          <Choice key={c} on={n === c} onClick={() => setN(c)} testId={`fine-tune-playoffs-${c}`}>
            {c}
          </Choice>
        ))}
      </div>
      <p className="mt-2 text-[13px] text-white/50">
        {n} of {teamCount} teams make it.
      </p>
      <SaveRow busy={busy} error={error} onSave={save} onMore={() => leave(onMore)} moreLabel="More playoff options" />
    </>
  )
}

/** A topic that keeps its existing editor (Scoring, Roster, and every "More … options"), alone on its screen. */
function EditorScreen({
  ctx,
  panel,
  title,
  sub,
  backLabel,
  onBack,
  onDone,
}: {
  ctx: SubPanelContext
  panel: SettingsSubPageId
  title: string
  sub?: string
  backLabel: string
  onBack: () => void
  onDone: () => void
}) {
  // The editor's save scope: leaving with unsaved edits asks first, as the settings hub does.
  const scope = useSaveScopeHandleRef()
  useEffect(() => {
    const check = () => Boolean(scope.ref.current?.isDirty())
    setFineTuneUnsavedCheck(check)
    return () => clearFineTuneUnsavedCheck(check)
  }, [scope.ref])
  const leave = (then: () => void) => {
    if (confirmDiscardIfDirty(scope.ref.current)) then()
  }
  return (
    <>
      <Header back={{ label: backLabel, onClick: () => leave(onBack) }} title={title} sub={sub} />
      <div className="af-core af-lsh-core-host" data-testid="fine-tune-editor" data-panel={panel}>
        <SettingsSaveScope key={panel} onReady={scope.onReady}>
          <InlineSettingsEditor ctx={ctx} panel={panel} />
        </SettingsSaveScope>
      </div>
      <button type="button" className="nl-button mt-5 w-full" onClick={() => leave(onDone)} data-testid="fine-tune-editor-done">
        Back to fine-tune
      </button>
    </>
  )
}
