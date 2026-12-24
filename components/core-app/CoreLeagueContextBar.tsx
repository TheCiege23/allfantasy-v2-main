'use client'

import { LeagueProgress } from '@/components/core-app/LeagueProgress'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { leagueWorkspaceMode } from '@/lib/league/league-workspace-navigation'
import { platformOnlyAuthority } from '@/lib/league/write-authority'
import { useEffect, useState, type ReactNode } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'

import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { CORE_SURFACE_LABELS, type CoreSurfaceKey } from '@/lib/core-app/coreSurface'
import {
  LEAGUE_CONCEPT_OPTIONS,
  PIRATE_BASE_FORMAT_OPTIONS,
  isLeagueConceptType,
  isPirateBaseFormat,
  leagueConceptLabel,
  pirateBaseFormatLabel,
  type LeagueConceptType,
  type PirateBaseFormat,
} from '@/lib/league/leagueConceptOptions'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { leagueConceptText } from '@/lib/core-app/shellCopy'
import { leagueRecommendationText } from '@/lib/core-app/leagueRecommendationText'
import { useMessages } from '@/components/i18n/useMessages'
import { leagueContextBarMessages } from '@/lib/core-app/messages/leagueContextBar'
import { StaleImportNote } from '@/components/league/StaleImportNote'
import '@/components/core-app/af-league-tabs.css'

/**
 * The bar's words in the reader's language (2026-10-03). It heads every in-league /core screen, and
 * a live Spanish check found its chips, league-type control and statuses all English.
 */
function useBarCopy() {
  const { language } = useOptionalLanguage()
  const m = useMessages(leagueContextBarMessages)
  const surfaceLabel = (surface: CoreSurfaceKey) => m.surfaceLabel(CORE_SURFACE_LABELS[surface])
  const concept = (label: string) => leagueConceptText(label, language)
  return { language, surfaceLabel, concept }
}

type CoreLeagueRecommendationValue = { action: string; rationale: string }

type CoreLeagueContextBarProps = {
  leagueId: string
  leagueName: string
  platform: string
  /**
   * The league's artwork and its letter fallback, both resolved by the page's
   * rail mapping.
   *
   * ⚠ PASSED IN, NOT DERIVED HERE. `imageOf` → `getLeagueTypeMedia` →
   * `resolveLeagueCardTypeKey` is a three-step resolution the rail already
   * performs for the same league, and a second copy of it in this bar is how the
   * chip in the rail and the crest in the header start showing different
   * artwork for one league.
   */
  logoUrl?: string | null
  logoLetter?: string
  /**
   * Where the source chip leads: the Overview's "what's on file" panel. Null for a
   * native league, which has no import to describe — the chip is then plain text.
   */
  coverageHref?: string | null
  syncLabel: string
  syncStale: boolean
  /** The last good sync. Over a day old, the bar says so in the open, not only inside "League details". */
  lastSyncedAt?: Date | string | null
  gameDayActive: boolean
  decisionAvailable?: boolean
  recommendation?: CoreLeagueRecommendationValue | null
  surface: CoreSurfaceKey
  /*
   * ⚠ SLOTS, SO THE BAR CAN PAINT BEFORE THE DECISION OS READ FINISHES. The page renders this
   * bar with the shell; only the Decision OS chip and the recommendation wait on
   * `resolveUserOsSnapshot`, so they stream into these slots instead of holding the league's
   * name, source and sync age back. The bar must not be re-mounted to swap them in — it owns the
   * league-type fetch and the select's state — which is why they are slots and not a fallback.
   * When a slot is given it replaces the matching prop entirely.
   */
  decisionSlot?: ReactNode
  recommendationSlot?: ReactNode
  /**
   * "Open League ↗" (LeagueTabs `OpenLeagueLink`), drawn after the identity line so it does not
   * cost a row of its own above this bar (2026-11-05 navigation cleanup).
   */
  workspaceLink?: ReactNode
}

/**
 * `available: null` is "not read yet": a muted chip that claims neither state.
 *
 * ⚠ THE CHIP SAYS "League insights", NOT "Decision OS". `docs/CLOSED_BETA_UI_QA_FIXES.md`
 * already renamed that phrase out of every surface it could reach, because it reads as
 * internal engineering jargon to a fantasy manager — but that pass covered
 * `app/league/[leagueId]/**` and never reached `/core`, where this chip renders on EVERY
 * in-league screen. The internal module name stays `decision-os`; only the label changed.
 */
export function CoreLeagueDecisionChip({ available }: { available: boolean | null }) {
  const m = useMessages(leagueContextBarMessages)
  const tone = available === null ? 'muted' : available ? 'decision' : 'muted'
  const label = available === null ? m.checking : available ? m.ready : m.building
  return (
    <span className="af-lctx-chip" data-tone={tone}>
      {m.leagueInsights} {label}
    </span>
  )
}

export function CoreLeagueRecommendation({
  leagueName,
  surface,
  recommendation,
}: {
  leagueName: string
  surface: CoreSurfaceKey
  recommendation: CoreLeagueRecommendationValue
}) {
  const { language, surfaceLabel } = useBarCopy()
  const m = useMessages(leagueContextBarMessages)
  const askChimmy = () => {
    window.dispatchEvent(
      new CustomEvent(COMMS_OPEN_EVENT, {
        detail: {
          tab: 'chimmy',
          // The question lands in the reader's own composer, so it is asked in their language.
          prefill: m.askChimmyPrefill(leagueName, surfaceLabel(surface)),
        },
      }),
    )
  }
  return (
    <div className="af-lctx-action">
      <span className="af-lctx-action-copy">
        {/* The Decision OS writes these in English; translated here, where the language is known. */}
        <strong>{leagueRecommendationText(recommendation.action, language)}</strong>
        <span>{leagueRecommendationText(recommendation.rationale, language)}</span>
      </span>
      <button type="button" onClick={askChimmy}>{m.askChimmy}</button>
    </div>
  )
}

export default function CoreLeagueContextBar({
  leagueId,
  leagueName,
  platform,
  logoUrl = null,
  logoLetter,
  coverageHref = null,
  syncLabel,
  syncStale,
  lastSyncedAt = null,
  gameDayActive,
  decisionAvailable,
  recommendation,
  surface,
  decisionSlot,
  recommendationSlot,
  workspaceLink = null,
}: CoreLeagueContextBarProps) {
  const { language, surfaceLabel, concept } = useBarCopy()
  const m = useMessages(leagueContextBarMessages)
  const router = useRouter()
  const selectId = useHydrationSafeId()
  const baseSelectId = useHydrationSafeId()
  const [leagueType, setLeagueType] = useState<LeagueConceptType | null>(null)
  /** The saved Pirate answer — dynasty or redraft. Null for every other type. */
  const [pirateBase, setPirateBase] = useState<PirateBaseFormat | null>(null)
  /*
   * ⚠ PIRATE IS NOT SAVED UNTIL IT IS ANSWERED. Choosing it opens the follow-up
   * and holds the save: the API rejects a Pirate confirmation without a base,
   * and the base is what decides the league's value book.
   */
  const [pirateDraft, setPirateDraft] = useState(false)
  const [canConfirm, setCanConfirm] = useState(false)
  /*
   * 🛑 WHETHER A PERSON HAS CONFIRMED THE TYPE, SAID OUT LOUD (2026-09-25). The select used to be
   * pre-filled with the imported guess and look exactly like an answer, and choosing the value it
   * already showed fired no change — so a correct guess could not be confirmed at all. Every trade
   * grade in the league is priced on this type.
   */
  const [confirmed, setConfirmed] = useState(false)
  const [typeStatus, setTypeStatus] = useState<'loading' | 'ready' | 'saving' | 'saved' | 'error'>('loading')
  /** The commissioner reopened a confirmed type's editor from its chip (or a grade's `#league-type` link). */
  const [editing, setEditing] = useState(false)

  /*
   * A grade's "Confirm your league type" link targets `#league-type`. On a confirmed league that
   * anchor is the compact chip, so arriving by it opens the editor it points at.
   */
  useEffect(() => {
    const openFromHash = () => {
      if (window.location.hash === '#league-type') setEditing(true)
    }
    openFromHash()
    window.addEventListener('hashchange', openFromHash)
    return () => window.removeEventListener('hashchange', openFromHash)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setTypeStatus('loading')
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/league-type`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('league type unavailable')
        return response.json() as Promise<{
          confirmation?: { type?: unknown; baseFormat?: unknown } | null
          suggestion?: { suggested?: unknown }
          storedType?: unknown
          /** The type trade grades are priced under right now (`leagueTypeBasis`). */
          gradedAs?: { type?: unknown } | null
          canConfirm?: boolean
        }>
      })
      .then((payload) => {
        // What the grades use comes before the stored column, which can lag it (a Sleeper keeper
        // league is stored `redraft` and graded as keeper). A confirmation outranks both.
        const raw =
          payload.confirmation?.type ?? payload.gradedAs?.type ?? payload.storedType ?? payload.suggestion?.suggested
        const base = payload.confirmation?.baseFormat
        setLeagueType(isLeagueConceptType(raw) ? raw : null)
        setPirateBase(raw === 'pirate' && isPirateBaseFormat(base) ? base : null)
        setPirateDraft(false)
        setCanConfirm(Boolean(payload.canConfirm))
        setConfirmed(isLeagueConceptType(payload.confirmation?.type))
        setTypeStatus('ready')
      })
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== 'AbortError') setTypeStatus('error')
      })
    return () => controller.abort()
  }, [leagueId])

  const saveLeagueType = async (next: LeagueConceptType, base: PirateBaseFormat | null) => {
    const previous = { leagueType, pirateBase }
    setLeagueType(next)
    setPirateBase(base)
    setPirateDraft(false)
    setTypeStatus('saving')
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/league-type`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        // `baseFormat` travels only with Pirate — no other type has the question.
        body: JSON.stringify(next === 'pirate' ? { type: next, baseFormat: base } : { type: next }),
      })
      if (!response.ok) throw new Error('save failed')
      setConfirmed(true)
      setEditing(false)
      setTypeStatus('saved')
      router.refresh()
      window.setTimeout(() => setTypeStatus('ready'), 2400)
    } catch {
      setLeagueType(previous.leagueType)
      setPirateBase(previous.pirateBase)
      setTypeStatus('error')
    }
  }

  const chooseLeagueType = (next: LeagueConceptType) => {
    if (next === 'pirate') {
      setPirateDraft(true)
      setTypeStatus('ready')
      return
    }
    void saveLeagueType(next, null)
  }

  const shownType = pirateDraft ? 'pirate' : leagueType
  const askPirateBase = canConfirm && shownType === 'pirate'
  const busy = typeStatus === 'loading' || typeStatus === 'saving'
  const pirateBaseLabel = leagueType === 'pirate' ? pirateBaseFormatLabel(pirateBase) : null
  const typeText =
    typeStatus === 'loading'
      ? m.loading
      : pirateBaseLabel
        ? `${concept(leagueConceptLabel(leagueType))} · ${concept(pirateBaseLabel)}`
        : concept(leagueConceptLabel(leagueType))
  /*
   * 🛑 THE FULL CONTROL ONLY WHEN IT IS NEEDED (2026-11-05). It drew a labelled select on every
   * in-league screen, for every league, including the ones whose type a person had already
   * confirmed — measured on allfantasy.ai, this bar plus the tab row filled a 375px phone's first
   * screen. An UNCONFIRMED type still gets the whole control, because every trade grade in the
   * league is priced on it; a confirmed one is a chip that reopens the editor. The editor stays
   * mounted (`hidden`), so its state and save path are exactly the ones that ran before.
   */
  const showEditor = canConfirm && (editing || pirateDraft || (typeStatus !== 'loading' && !confirmed))
  const typeStatusText =
    typeStatus === 'saving'
      ? m.saving
      : typeStatus === 'saved'
        ? m.saved(concept(leagueConceptLabel(leagueType)))
        : typeStatus === 'error'
          ? m.loadSaveError
          : pirateDraft
            ? m.pickPirateBase
            : typeStatus === 'ready' && !confirmed
              ? m.notConfirmed
              : ''
  return (
    <section className="af-lctx" aria-label={m.systemStatus(leagueName)}>
      {/*
        The league, named once.

        🛑 IT WAS NAMED NOWHERE. `LeagueTabs` used to carry an `af-lt-league`
        chip — "In league / <name>" — and it was removed when this bar was
        added, on the reasoning that the page header names the league. This IS
        that header, and it printed the name only into `aria-label`. So on every
        in-league screen the visible answer to "which league am I looking at"
        was the rail's highlighted chip, which is exactly the answer the tab bar
        was built to replace — and on an account with sixty leagues it is not an
        answer at all. (The orphaned `.af-lt-league-name` rules left behind in
        af-league-tabs.css are what this restores.)

        ⚠ `<h1>` DELIBERATELY NOT USED. Screens below this own the page heading,
        and two h1s on one document is worse for a screen reader than the plain
        strong element here. The bar's own `aria-label` already scopes it.
      */}
      <div className="af-lctx-identity">
        <span className="af-lctx-crest" aria-hidden>
          <LeagueMark
            src={logoUrl}
            letter={logoLetter || (Array.from(leagueName.trim() || '•')[0] ?? '•').toUpperCase()}
            className="af-lctx-crest-img"
          />
        </span>
        <strong className="af-lctx-name" title={leagueName}>
          {leagueName}
        </strong><LeagueProgress id={leagueId} />
        {/*
          The type, one chip wide. A commissioner's chip opens the editor below it; a member's is
          plain text, because there is nothing for them to change.
        */}
        {canConfirm && !showEditor ? (
          <button
            type="button"
            id="league-type"
            className="af-lctx-typechip"
            data-confirmed={confirmed ? 'true' : 'false'}
            title={m.leagueType}
            onClick={() => setEditing(true)}
          >
            <span className="af-lctx-typechip-k">{m.leagueType}</span>
            <span className="af-lctx-typechip-v">{typeText}</span>
            {confirmed ? <span className="af-lctx-typechip-ok" aria-hidden>✓</span> : null}
          </button>
        ) : !canConfirm ? (
          <span id="league-type" className="af-lctx-typechip" data-confirmed={confirmed ? 'true' : 'false'} title={m.leagueType}>
            <span className="af-lctx-typechip-k">{m.leagueType}</span>
            <span className="af-lctx-typechip-v">{typeText}</span>
            {confirmed ? <span className="af-lctx-typechip-ok" aria-hidden>✓</span> : null}
          </span>
        ) : null}
        {!showEditor ? <small className="af-lctx-typestatus" role="status" aria-live="polite">{typeStatusText}</small> : null}
      </div>
      {workspaceLink}

      <details className="af-lctx-details"><summary>{m.leagueDetails}</summary>
      <div className="af-lctx-statuses">
        {coverageHref && leagueWorkspaceMode(platformOnlyAuthority(platform), language).authority !== 'NATIVE' ? (
          /*
           * ⚠ A CLIENT NAVIGATION CANNOT BE TRUSTED TO LAND ON THE ANCHOR BY ITSELF. The
           * panel streams in behind its own Suspense boundary, so when Next looks for the
           * hash target after navigating, the element usually does not exist yet. The
           * panel scrolls itself into view on mount when the hash names it
           * (`ScrollToHashOnMount`), which covers a fresh load and a tab switch alike.
           * A plain <a> would have side-stepped none of that and cost a full reload.
           */
          <Link
            className="af-lctx-chip af-lctx-chip--link"
            data-tone="source"
            href={coverageHref}
            title={m.importTitle}
          >
            {m.importChip(platform.toUpperCase())}
          </Link>
        ) : (
          <span className="af-lctx-chip" data-tone="source">
            {leagueWorkspaceMode(platformOnlyAuthority(platform), language).badge}
          </span>
        )}
        <span className="af-lctx-chip" data-tone={gameDayActive ? 'live' : syncStale ? 'warn' : 'fresh'}>
          {gameDayActive
            ? m.gameDay
            : syncStale ? m.updatesDelayed : m.connected}
        </span>
        {decisionSlot !== undefined ? decisionSlot : <CoreLeagueDecisionChip available={Boolean(decisionAvailable)} />}
        <span className="af-lctx-chip" data-tone="chimmy">
          Chimmy · {surfaceLabel(surface)}
        </span>
      </div></details>
      <StaleImportNote className="af-lctx-stale" platform={platform} lastSyncedAt={lastSyncedAt} />

      {/* The grading control: shown for an unconfirmed type, or when the chip reopens it. Grade links target `#league-type`. */}
      {canConfirm ? (
      <div className="af-lctx-type" id={showEditor ? 'league-type' : undefined} data-confirmed={confirmed ? 'true' : 'false'} hidden={!showEditor}>
          <label htmlFor={selectId}>{m.leagueType}</label>
          {canConfirm ? (
            <select
              id={selectId}
              value={shownType ?? ''}
              disabled={busy}
              onChange={(event) => {
                if (isLeagueConceptType(event.target.value)) chooseLeagueType(event.target.value)
              }}
            >
              <option value="" disabled>{concept('Choose league type')}</option>
              {LEAGUE_CONCEPT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>{concept(option.label)}</option>
              ))}
            </select>
          ) : null}
          {askPirateBase ? (
            /*
             * The Pirate follow-up. Sits inside the same `.af-lctx-type` group, so on
             * a phone it scrolls with the status row rather than wrapping under it,
             * and it picks up the same select styling.
             */
            <>
              <label htmlFor={baseSelectId}>{m.rostersCarryOver}</label>
              <select
                id={baseSelectId}
                value={pirateDraft ? '' : (pirateBase ?? '')}
                disabled={busy}
                onChange={(event) => {
                  if (isPirateBaseFormat(event.target.value)) void saveLeagueType('pirate', event.target.value)
                }}
              >
                <option value="" disabled>{m.choose}</option>
                {PIRATE_BASE_FORMAT_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>{concept(option.label)}</option>
                ))}
              </select>
            </>
          ) : null}
          {/*
            Confirming the type already shown. A select cannot do it — picking the value it holds
            fires no change — so an unconfirmed league gets an explicit button.
          */}
          {canConfirm && !confirmed && typeStatus === 'ready' && leagueType && !pirateDraft ? (
            <button
              type="button"
              className="af-lctx-confirm"
              onClick={() => void saveLeagueType(leagueType, leagueType === 'pirate' ? pirateBase : null)}
              disabled={leagueType === 'pirate' && !pirateBase}
            >
              {m.confirm} {concept(leagueConceptLabel(leagueType))}
            </button>
          ) : null}
          {showEditor ? <small role="status" aria-live="polite">{typeStatusText}</small> : null}
          {editing && confirmed && !pirateDraft ? (
            <button type="button" className="af-lctx-typedone" onClick={() => setEditing(false)}>
              {m.done}
            </button>
          ) : null}
      </div>
      ) : null}

      {recommendationSlot !== undefined ? (
        recommendationSlot
      ) : recommendation ? (
        <CoreLeagueRecommendation leagueName={leagueName} surface={surface} recommendation={recommendation} />
      ) : null}
    </section>
  )
}
