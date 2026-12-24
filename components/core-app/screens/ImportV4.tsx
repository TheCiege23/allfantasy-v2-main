'use client'

import { PlatformMark } from '../import/PlatformMark'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { importCopy, isSpanish, resultCount, unconfirmedImport } from '@/lib/i18n/importMessages'

import Image from 'next/image'
import { ImportOverview, LeagueFilters } from '@/components/core-app/import/ImportOverview'
import { clearFilters, includesRow, orderPlatforms, type Connection } from '@/components/core-app/import/importStatus'
import Link from 'next/link'
import { ImportTabs, ManageImports } from '@/components/core-app/import/ManageImports'
import { splitDiscovered, useImportHistory } from '@/components/core-app/import/useImportHistory'
import { useBackgroundBatch, type StoredBatch } from '@/components/core-app/import/useBackgroundBatch'
import { BulkImportProgress, type BulkStatus } from '@/components/core-app/import/BulkImportProgress'
import { ArrowLeft, ArrowRight, Check, ChevronRight, ShieldCheck } from 'lucide-react'
import posthog from 'posthog-js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IMPORT_SEARCH_MIN_ROWS, matchesImportSearch } from '@/lib/league-import/importListSearch'
/*
 * ⚠ af-core.css FIRST, AND IT IS LOAD BEARING — the same omission that shipped on the landing
 * page and again on LeagueHome. This screen's root is <div className="af-core af-im">, and the
 * `.af-core` token layer (--surface, --line, --accent, --text2 …) plus the shared primitives it
 * carries (.af-platform, .af-btn, .af-label, .af-chip, .af-readonly, .af-num) all live in
 * af-core.css. af-import.css defines only the `af-im-*` rules on top of them.
 *
 * Without this import nothing throws and nothing 404s: every var() resolves to nothing, so the
 * platform cards paint transparent with 0px borders, the buttons lose their chrome and render as
 * bare text, and the screen reads as a broken/older design. It looked FINE whenever the user
 * arrived by client-side navigation from a screen that had already imported af-core.css (AuthV4,
 * LandingV4, PricingV4 …) and broken on a direct load or hard refresh of /import — which is what
 * made it appear to "keep reverting".
 *
 * It has to be a JS import, not an `@import` inside af-import.css: per app/layout.tsx, an @import
 * inside a route-bundled CSS file is dropped whenever another af-*.css is concatenated ahead of it.
 */
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-import.css'
import {
  IMPORT_PROVIDER_UI_OPTIONS,
  getImportProviderLabel,
  getImportProviderSupportedSports,
  importComingSoonMessage,
  isImportProviderAvailable,
  supportsImportProviderDiscovery,
} from '@/lib/league-import/provider-ui-config'
import { canMoveToAllFantasy } from '@/lib/league/platformMovePolicy'
import { FantraxUpload } from '@/components/core-app/import/FantraxUpload'
import { YahooSnapshotImport } from '@/components/core-app/import/YahooSnapshotImport'
import { openYahooCopyPaste, useYahooCopyPasteEnabled } from '@/components/core-app/import/yahooCopyPaste'
import { EspnConnectPanel } from '@/components/core-app/import/EspnConnectPanel'
import { EspnLeagueCheck, type EspnLeagueCheckStatus } from '@/components/core-app/import/EspnLeagueCheck'
import { EspnTeamCodeVerify } from '@/components/core-app/import/EspnTeamCodeVerify'
import { ImportGuide } from '@/components/core-app/import/ImportGuide'
import { ImportInviteCard } from '@/components/core-app/import/ImportInviteCard'
import { LeagueInvitePanel } from '@/components/core-app/LeagueInvitePanel'
import { ImportProgress, type ImportStep } from '@/components/core-app/import/ImportProgress'
import { ImportDone, type ImportDoneStat } from '@/components/core-app/import/ImportDone'
import LeagueTypeConfirm from '@/components/league/LeagueTypeConfirm'
import { markOnce, track, type Sport } from '@/lib/analytics/dataLayer'
import { readBackfillOutcome } from '@/lib/league-import/backfillOutcome'
import { resolveSourceLink } from '@/lib/league-links/sourceLinkResolver'
import {
  discoverProviderLeagues,
  fetchImportPreview,
  submitImportCreation,
} from '@/lib/league-import/LeagueCreationImportSubmissionService'
import type { ImportCoverageKey, ImportProvider } from '@/lib/league-import/types'
import { IMPORT_COVERAGE_LABELS } from '@/lib/league-import/importCoverageSummary'
import {
  labelCoverageKeys,
  readPreviewCoverage,
  type PreviewCoverage,
} from '@/lib/league-import/previewCoverageView'
import { toYahooLeagueKey } from '@/lib/league-import/yahooLeagueKey'
import { connectYahooHref, describeYahooError } from '@/lib/yahoo/connectYahoo'
import { detectProviderFromLink } from '@/lib/league-import/detectProviderFromLink'
import { postImportChimmyHref } from '@/lib/core-app/connectLeague'
import { ImportReviewPanel, type ImportReviewState } from '@/components/import/ImportReviewPanel'
import { ImportLeagueTypePicker } from '@/components/import/ImportLeagueTypePicker'
import { ImportOtherHalfPicker } from '@/components/import/ImportOtherHalfPicker'
import { ImportRookieDraftQuestion } from '@/components/import/ImportRookieDraftQuestion'
import { hasRookieDraft } from '@/lib/dynasty-core/rookieDraftDone'
import {
  asksForOtherHalf,
  importOtherHalfHref,
  NO_OTHER_HALF,
  pairWithLeagueIdFor,
  type OtherHalfChoice,
} from '@/lib/league-import/otherHalf'
import { readImportReview } from '@/lib/league-import/review/readImportReview'
import type { ImportReview, ImportReviewOverrides } from '@/lib/league-import/review/types'
import { ImportVerifyGate } from '@/components/core-app/import/ImportVerifyGate'
import { BrandShield } from '@/components/brand/BrandShield'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

/**
 * Import & connect — the "landing, auth & import" handoff, wired to the real job.
 *
 * ⚠ THIS DRIVES THE SAME PIPELINE AS THE LIVE IMPORT, VIA THE SAME CLIENT SERVICE.
 * discover → preview → commit, through LeagueCreationImportSubmissionService, which
 * is what components/unified-import-ui/LeagueImportFlow.tsx already uses. Nothing
 * here re-implements a fetch against /api/leagues/import/*: a second copy of that
 * sequence would drift from the first, and the error mapping alone (verification,
 * age gate, "Connect Yahoo in League Sync", ESPN cookie expiry) is a body of
 * knowledge worth exactly one implementation.
 *
 * ⚠ PROVIDER AVAILABILITY COMES FROM provider-ui-config, NEVER FROM THIS FILE.
 * The handoff draws six selectable providers; only sleeper, espn and yahoo are
 * usable end to end. Showing all six is right; letting someone pick one that
 * cannot finish is not.
 *
 * ⚠ YAHOO TAKES NO IDENTIFIER. It lists leagues from the user's CONNECTED Yahoo
 * account over OAuth, so the handoff's "each provider swaps its own field" does
 * not hold for it. Sleeper also discovers from a linked account when the username
 * is left blank, which is why discovery is attempted automatically for both.
 *
 * ⚠ THE ATTESTATION STEP IS NOT OPTIONAL. The server gate returns
 * requiresAttestation when a verified member imports a league they do not
 * commission, or when a provider cannot be auto-verified. Treating that as a plain
 * error would dead-end every such import, so it renders a confirm panel and
 * re-submits with the attestation attached — the same shape the live flow sends.
 */

export type ImportPreviewState = 'pick' | 'connecting' | 'result'

/** Same lockup as the landing, pricing and auth screens. */
function Shield() {
  return <BrandShield />
}

/** Import also opens directly from the dashboard, independent of signup. */
function StepBar({ current, names, label, done }: { current: number; names: string[]; label: string; done: string }) {
  return (
    <ol className="af-im-route" aria-label={label}>
      {names.map((name, i) => {
        const complete = i + 1 < current
        return (
          <li key={name} aria-current={i + 1 === current ? 'step' : undefined} data-complete={complete}>
            <span aria-hidden>{complete ? <Check size={15} strokeWidth={3} /> : i + 1}</span>
            <div>{name}{complete && <small>{done}</small>}</div>
          </li>
        )
      })}
    </ol>
  )
}

type DiscoveredLeague = {
  avatarUrl?: string | null
  leagueType?: string
  receptionPoints?: number | null
  sourceId: string
  name: string
  sport?: string
  season?: string
  totalTeams?: number
  /**
   * This user deleted this league from AllFantasy before. Set by
   * `/api/leagues/import/discover`; see lib/league-delete/leagueTombstones.ts.
   *
   * Optional because older cached payloads and any provider branch that has not
   * been through `markPreviouslyDeleted` simply will not carry it — absent is
   * treated as "not deleted", which is the safe reading: the import path checks
   * the tombstone server-side regardless, so a missing flag costs a confirmation
   * prompt, never a silent re-import.
   */
  previouslyDeleted?: boolean
}

/**
 * Leagues that must start UNTICKED: the ones this user previously deleted.
 *
 * 🛑 THE TICK IS THE CONFIRMATION. The user asked for a league they removed not
 * to come back, so a bulk import must not sweep it back in by default —
 * defaulting it checked would reproduce the exact resurrection the tombstone
 * exists to stop, just with a checkbox in front of it.
 */
function defaultExclusionsFor(found: DiscoveredLeague[]): Record<string, true> {
  const next: Record<string, true> = {}
  for (const league of found) {
    if (league.previouslyDeleted) next[league.sourceId] = true
  }
  return next
}

function initialSelection(provider: ImportProvider, pending: DiscoveredLeague[]): Record<string, true> {
  // A single preview needs no bulk opt-in. Never silently enroll an entire Sleeper account.
  if (provider !== 'sleeper' || pending.length < 2) return defaultExclusionsFor(pending)
  const excluded: Record<string, true> = {}
  for (const row of pending) excluded[row.sourceId] = true
  return excluded
}

type Phase =
  | { k: 'idle' }
  | { k: 'discovering' }
  | { k: 'previewing'; sourceId: string }
  | {
      k: 'attest'
      sourceId: string
      message: string
      /* The team picked on the preview, carried through the confirmation so "Confirm and
         continue" can commit straight away without asking again. */
      claimTeamId?: string | null
    }
  /*
   * `coverage` is nullable, and the distinction is load-bearing. `null` means the preview did not
   * carry a summary — an older deployment, or a shape we could not read — and the screen must then
   * say NOTHING about coverage rather than render an empty gap list, which would read as "we
   * checked and everything is fine". Absent is not the same as complete.
   */
  | {
      k: 'preview'
      sourceId: string
      leagueName: string
      attested: boolean
      coverage: PreviewCoverage | null
      /*
       * Non-null when the server let us SEE the league but not import it — today, only a public ESPN
       * league previewed without a connected ESPN account. The text is the gate's own reason, so the
       * fix it names is the one the commit route actually enforces.
       */
      importBlockedReason: string | null
      /*
       * The teams to choose from, for a provider that cannot tell us which one is the importer's
       * (Fleaflicker). Null when no choice is needed. Without a pick the league imports with every
       * team unclaimed — which is what made a Fleaflicker import invisible on Portfolio.
       */
      teams: PreviewTeam[] | null
      claimTeamId: string | null
      /*
       * A PUBLIC ESPN league previewed without proof (`importBlockedReason` set): the answer to
       * "Who's the commissioner?". `espn` / `member` unlock the team picker and a no-cookie import;
       * `me` points at Connect ESPN. Null until answered, and always null for other providers.
       */
      espnRunBy: EspnRunBy | null
      /* `dataQuality.coverageSummary` — every bucket, for the compact "what comes across" list. */
      coverageRows: PreviewCoverageRow[]
      /*
       * The server proved membership but the provider reports no commissioner (Fantrax with a
       * Secret ID). Ticking "I'm the commissioner" sets `attested`, and the commit then records it.
       */
      canConfirmCommissioner: boolean
      /*
       * "Review your import", built server-side. Null when the server is older or the review could
       * not be built — the panel below then shows exactly what it showed before this existed.
       */
      review: ImportReview | null
    }
  | { k: 'committing'; sourceId: string }
  | {
      k: 'done'
      leagueId: string
      leagueName: string
      /** The league's sport, when discovery reported one — carried into Chimmy's first question. */
      sport?: string | null
      backfilled: boolean
      /*
       * 6d's "seasons of history" card. NULLABLE on purpose: readBackfillOutcome
       * exists precisely because a resolved backfill promise does not mean seasons
       * were written, and it returns null when the provider's answer is unreadable.
       * Null means "we do not know", which 6d renders by omitting the card rather
       * than by printing a 0 that would read as "no history found".
       */
      seasonsImported: number | null
      sourceId: string
      existed: boolean
      skipped: boolean
      attested: boolean
      /*
       * True when this request attached the caller to a league ANOTHER account already
       * imported (a provider-proven real member joining an existing league), rather than
       * creating a new one. Distinct from `existed`, which means THIS account already ran
       * this import. See `claimExistingLeagueForMember` in ImportedLeagueCommitService —
       * saying "your league has been imported" here would be wrong twice: nothing of
       * theirs was imported, and the league was not new.
       */
      joinedExisting: boolean
      /** A team-less league mate: co-owner of a shared team, or a viewer. Null for a team claim. */
      joinedAs?: 'co_owner' | 'viewer' | null
      /** They had pasted this Yahoo league, and this read of Yahoo brought that same league to life. */
      pastedCopyNowLive?: boolean
      /** The confirm screen's other half: linked (or why not), or "I'll import it next". */
      pairLink?: { ok: true; otherName: string | null } | { ok: false; error: string } | null
      importOtherHalfNext?: boolean
    }

interface PreviewTeam {
  teamId: string
  teamName: string
  ownerName: string
  /** The provider flags it as a commissioner's team: claimable only with a connected account. */
  commissionerTeam?: boolean
}

/** "Who's the commissioner of this league on ESPN?" — see `espnPublicMemberImport.ts`. */
type EspnRunBy = 'espn' | 'member' | 'me'

const ESPN_RUN_BY_OPTIONS: ReadonlyArray<{ value: EspnRunBy; label: string; help: string }> = [
  {
    value: 'espn',
    label: 'ESPN runs it',
    help: 'A public league you joined on ESPN. Pick your team — no ESPN sign-in needed.',
  },
  {
    value: 'member',
    label: 'Someone else in the league',
    help: 'Pick your team — no ESPN sign-in needed. Your commissioner can connect later.',
  },
  {
    value: 'me',
    label: "I'm the commissioner",
    help: 'Connect ESPN once so we can confirm it. That unlocks invites and assigning teams.',
  },
]

/**
 * Providers whose preview must ask "which team is yours?" before importing.
 *
 * ⚠ FLEAFLICKER ONLY, AND ON PURPOSE. Sleeper, ESPN, Yahoo and MFL prove the caller's team through
 * the connected account, and Fantrax asks at discovery (its rows ARE teams). Fleaflicker has no
 * account at all, so nothing else can ever say which team is the importer's.
 */
const PICKS_TEAM_ON_PREVIEW: readonly ImportProvider[] = ['fleaflicker']

/**
 * What the preview card shows for the team choice and the Import button. One function, so the
 * picker, the blocked message and the button cannot disagree about which state they are in.
 *
 *   espnAsk     a PUBLIC ESPN league previewed without proof — ask "Who's the commissioner?"
 *   espnMember  …answered "ESPN runs it" / "someone else": pick a team, import with no cookies
 *   showPicker  the team list is on screen
 *   blocked     Import stays off for a reason other than "pick a team"
 */
function previewImportState(
  provider: ImportProvider,
  phase: {
    importBlockedReason: string | null
    teams: PreviewTeam[] | null
    espnRunBy: EspnRunBy | null
    claimTeamId: string | null
  },
) {
  const espnAsk = provider === 'espn' && phase.importBlockedReason !== null && phase.teams !== null
  const espnMember = espnAsk && (phase.espnRunBy === 'espn' || phase.espnRunBy === 'member')
  const showPicker = phase.teams !== null && (phase.importBlockedReason === null || espnMember)
  const blocked = phase.importBlockedReason !== null && !espnMember
  const needsPick = showPicker && !phase.claimTeamId
  return { espnAsk, espnMember, showPicker, blocked, needsPick }
}

/** The Import button names what is still missing, so a disabled button never just sits there. */
function importButtonLabel(
  provider: ImportProvider,
  phase: Parameters<typeof previewImportState>[1],
): string {
  const st = previewImportState(provider, phase)
  if (st.espnAsk && phase.espnRunBy === null) return 'Answer the question first'
  if (st.espnAsk && phase.espnRunBy === 'me') return 'Connect ESPN first'
  if (st.needsPick) return 'Pick your team first'
  return 'Import this league'
}

/** Read `managers` off a preview defensively — it crossed a network. */
function readPreviewTeams(raw: unknown): PreviewTeam[] {
  if (!Array.isArray(raw)) return []
  const out: PreviewTeam[] = []
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue
    const r = m as Record<string, unknown>
    const teamId = typeof r.rosterId === 'string' || typeof r.rosterId === 'number' ? String(r.rosterId) : ''
    if (!teamId || out.some((t) => t.teamId === teamId)) continue
    const teamName = typeof r.teamName === 'string' && r.teamName.trim() ? r.teamName.trim() : `Team ${teamId}`
    const ownerName =
      typeof r.displayName === 'string' && r.displayName.trim() && r.displayName.trim() !== teamName
        ? r.displayName.trim()
        : ''
    out.push({ teamId, teamName, ownerName, ...(r.isCommissionerTeam === true ? { commissionerTeam: true } : {}) })
  }
  return out
}

interface PreviewCoverageRow {
  key: string
  label: string
  state: 'full' | 'partial' | 'missing' | 'pending'
  count: number | null
}

const COVERAGE_STATE_TEXT: Record<PreviewCoverageRow['state'], string> = {
  pending: 'Loads after import',
  full: 'Included',
  partial: 'Partial',
  missing: 'Not included',
}

/**
 * `dataQuality.coverageSummary`, labelled with the SHARED user-facing nouns rather than the
 * preview builder's own `label` field — see the drift warning above `COVERAGE_LABELS` in
 * ImportedLeaguePreviewBuilder. A key we hold no label for is dropped, never shown raw.
 */
function readPreviewCoverageRows(raw: unknown): PreviewCoverageRow[] {
  if (!Array.isArray(raw)) return []
  const out: PreviewCoverageRow[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const key = typeof r.key === 'string' ? r.key : ''
    const noun = key && key in IMPORT_COVERAGE_LABELS ? IMPORT_COVERAGE_LABELS[key as ImportCoverageKey] : ''
    if (!noun) continue
    const state = r.pendingHistory === true && r.state === 'partial' ? 'pending'
      : r.state === 'full' || r.state === 'partial' || r.state === 'missing' ? r.state : null
    if (!state) continue
    const count = typeof r.count === 'number' && Number.isFinite(r.count) ? r.count : null
    out.push({ key, label: noun.charAt(0).toUpperCase() + noun.slice(1), state, count })
  }
  return out
}

const FIELD_BY_PROVIDER: Partial<
  Record<ImportProvider, { label: string; placeholder: string; help: string }>
> = {
  sleeper: {
    label: 'Sleeper username',
    placeholder: 'your-sleeper-username',
    help: 'We look up your public leagues from this username. No password, ever. Leave it blank to use the Sleeper account already linked to your profile.',
  },
  espn: {
    label: 'ESPN league ID',
    placeholder: 'NFL ID or MLB:2026:123456',
    /*
     * ⚠ "Public leagues import directly" WAS NOT TRUE, and it cost a real user a
     * long detour. ESPN import is gated on finding YOUR team in the league, which
     * commissionerGate resolves from the SWID cookie -- so a connected ESPN account
     * is required for every ESPN league, public ones included. The old copy sent
     * people to type an ID that could not work, and the failure then pointed at
     * League Sync rather than at the settings page that actually fixes it.
     */
    /*
     * ⚠ THIS SENT PEOPLE TO SETTINGS, AND SETTINGS IS NO LONGER WHERE IT HAPPENS.
     * The connect panel is on this screen now (6b), so naming another page would
     * send someone away from the control that is already in front of them — the
     * same errand the /settings error link used to be.
     */
    /*
     * ⚠ NEVER SAID WHERE THE ID LIVES. A beta tester had to find it themselves in
     * the ESPN URL — parseEspnSourceInput already accepts the full league URL
     * (extracts `leagueId=`), the help text just never told anyone that.
     */
    help: 'Step 1 · Paste your league ID or the whole league URL — it’s the leagueId= number in fantasy.espn.com/football/league?leagueId=123456 — then press Test connection. We never ask for your ESPN password.',
  },
  /*
   * ⚠ THIS IS A LEAGUE ID, NOT A SNAPSHOT ID — the provider changed shape under
   * this entry. Fantrax has a real read API (`fxea`), so a league is readable
   * from the id in its URL and the CSV export is no longer the only way in.
   *
   * ⚠ AND IT IS NOT THE SECRET ID. Fantrax also issues a per-user Secret ID that
   * would list every league someone is in — it is a credential, it is never
   * asked for here, and discovery works from the public league id instead.
   */
  /*
   * ⚠ THE PLACEHOLDER WAS A REAL LEAGUE'S ID (Cream Bowl, the league the API shapes were captured
   * against), so anyone who pressed Find without typing saw a stranger's league. An obviously
   * invented example cannot be mistaken for one to use. And "Never your Fantrax password or Secret
   * ID" read as an instruction to paste it NOWHERE — which contradicts the Secret ID option this
   * same screen offers; the sentence is about THIS box.
   */
  fantrax: {
    label: 'Fantrax league ID',
    placeholder: 'abcd1234efgh5678',
    help: 'The ID is the code in your league URL — fantrax.com/fantasy/league/THIS-PART/home. Paste either. We will show you the teams so you can pick yours. This box never needs your Fantrax password or Secret ID.',
  },
  /*
   * ⚠ THE ONLY PROVIDER HERE THAT ASKS FOR NOTHING BUT A NUMBER. Fleaflicker's
   * JSON API is public, so there is no account to connect, no cookie to paste
   * and no key to find — which is worth saying, because every other tile on
   * this screen has taught the user to expect a setup step first.
   */
  /*
   * ⚠ NAMES THE SETUP STEP, LIKE ESPN'S DOES. MFL's export API takes an API key
   * on every call — private leagues and public ones alike — so a user who pastes
   * a league id without saving a key first gets a failure that is about setup,
   * not about their league. ESPN learned this the expensive way; the copy here
   * starts where that one ended up.
   */
  mfl: {
    label: 'MFL league ID',
    placeholder: '12345 or paste the league URL',
    help: 'Save your MFL API key once under Settings → Connected Accounts, then paste a league ID here. MFL needs the key for every league, public ones included. The key is not your password.',
  },
  fleaflicker: {
    label: 'Fleaflicker league ID',
    placeholder: '206154',
    help: 'The number in your league URL — fleaflicker.com/nfl/leagues/THIS-PART. Nothing to connect first: Fleaflicker publishes league data, so we read it without an account.',
  },
}

/**
 * Where the MFL API key is saved: `MflApiKeyConnection`, mounted in Settings → Connected Accounts.
 *
 * 🛑 THE TILE AND THE ERROR NAMED DIFFERENT PLACES. The tile said "Settings → Connected Accounts";
 * the refusal said "in League Sync", which has no MFL key form at all. Both now name this page, and
 * both link to it.
 */
const MFL_KEY_HREF = '/settings?tab=connected'

/** Set when Connect is pressed on an empty field; typing into the field makes it obsolete. */
const EMPTY_LEAGUE_ID_ERROR = 'Enter a league ID to continue.'

/*
 * Why an unavailable provider cannot be used is `importComingSoonMessage` in provider-ui-config —
 * the same sentence the landing strip, /commissioners and the import API's refusal use. This screen
 * used to carry its own Yahoo line ("paused while Yahoo reviews our API access"), a third wording of
 * one status; it now reads the shared one, which also names where the user CAN import from today.
 */

/**
 * Some gate failures name a prerequisite without saying where to satisfy it —
 * "Link your Sleeper account…", "Connect Yahoo in League Sync…", "Reconnect ESPN…".
 * Observed live: the Sleeper commissioner check returns exactly that and the
 * screen had no way forward, which turns a solvable setup step into a dead end.
 * /leagues is where those messages point, so the message gets a destination.
 * (It used to name LeagueSyncDashboard, which is retired — the route survives it.)
 *
 * Matched on the action words rather than on exact strings: these sentences come
 * from several gates and are edited independently, and a literal match would
 * quietly stop working the first time one is reworded.
 */
function needsConnectionSetup(message: string): boolean {
  return /\b(link|connect|reconnect)\b/i.test(message)
}

/**
 * What to say when the lookup worked and found nothing.
 *
 * ⚠ "NO LEAGUES" IS AN ANSWER, NOT AN ABSENCE OF ONE. Rendering it as a blank
 * screen is the single worst option: it is indistinguishable from a dead button,
 * and it hides the two things the person could actually act on.
 *
 * ⚠ IT MUST NOT CLAIM WHICH CAUSE IT WAS. For Yahoo, an empty list is consistent
 * with an approval that omitted fantasy read access AND with the leagues living
 * on a different Yahoo account, and this screen cannot tell those apart — Yahoo
 * answers both with an empty collection rather than an error. Naming one would be
 * a confident guess, so it names both and offers the step that resolves either.
 */
const YAHOO_SPORT_WORDS: Partial<Record<string, string>> = { NFL: 'football', NBA: 'basketball', MLB: 'baseball', NHL: 'hockey' }

/** The sports this account may import from Yahoo, in words: "football or basketball". Read from the config, never typed. */
function yahooSportWords(allSports: boolean, { exceptFootball = false } = {}): string {
  const words = getImportProviderSupportedSports('yahoo', { preview: allSports })
    .filter((sport) => !exceptFootball || sport !== 'NFL')
    .map((sport) => YAHOO_SPORT_WORDS[sport] ?? sport)
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}` : words.join('')
}

function emptyDiscoveryMessage(provider: ImportProvider, yahooAllSports: boolean): string {
  if (provider === 'yahoo') {
    return (
      `Yahoo answered, and listed no ${yahooSportWords(yahooAllSports)} leagues on the connected account. ` +
      'That happens when the Yahoo approval did not include fantasy read access, ' +
      'or when the leagues sit on a different Yahoo account. Reconnect and approve ' +
      'read-only access to try again.'
    )
  }
  if (provider === 'sleeper') {
    /* No setup words here: an empty Sleeper result is usually a typo, and a
       "connect your accounts" link would send someone to fix what is not broken. */
    return (
      'No NFL or NBA leagues came back for that Sleeper username this season. Check the ' +
      'spelling, or leave it blank to use the Sleeper account on your profile.'
    )
  }
  return 'The lookup worked, but no NFL leagues came back for that account.'
}

/**
 * Per-league outcome of a bulk run, in the user's terms. "Already imported" is a
 * success state, not a failure — the league is present and was not overwritten.
 *
 * ⚠ 'not-found' AND 'provider-unavailable' USED TO BOTH BE 'failed'. A league that
 * genuinely does not exist and a league Sleeper is rate-limiting us on right now are
 * not the same problem — one never resolves on retry, the other reliably does once
 * the pacing backoff below has let the provider cool down — and collapsing both into
 * one "Failed" badge told the user nothing about which retry was worth making. See
 * `mapGateFailureStatus` in lib/league-import/commissionerGateResponse.ts, which is what
 * makes `res.status` carry this distinction now instead of a flat 403.
 */
const BULK_STATUS_LABEL: Record<BulkStatus, string> = {
  importing: 'Importing…',
  done: 'Imported',
  exists: 'Already imported',
  'needs-attestation': 'Needs your confirmation',
  'not-found': 'League not found',
  'provider-unavailable': 'Provider unavailable — retry',
  failed: 'Failed',
  unconfirmed: 'Unconfirmed',
}

/** Comes back to the Yahoo tab they chose rather than the default Sleeper one. */
const YAHOO_CONNECT_HREF = connectYahooHref('/import?provider=yahoo')

/**
 * The `?` affordance the handoff puts beside the READ-ONLY chip, the field label
 * and "What we read".
 *
 * ⚠ A `title` ATTRIBUTE IS NOT AN AFFORDANCE. The READ-ONLY chip already carried
 * its explanation that way and nobody could tell: a native tooltip has no visible
 * trigger, never appears on touch, and takes about a second to show on hover. The
 * three places this screen has something to explain are exactly the three where a
 * visitor is deciding whether to hand over an account, so the explanation has to
 * be visibly available.
 *
 * A <button> rather than a hover-only span, so it opens on tap and on Enter and is
 * reachable by keyboard. The bubble is rendered, not `title`-driven, so it is
 * styled and legible in every theme.
 */
function Hint({ label, children }: { label: string; children: React.ReactNode }) {
  /*
   * ⚠ TWO FLAGS, NOT ONE — A SINGLE `open` MAKES THE CLICK CLOSE IT. With hover
   * setting the same boolean the click toggles, a mouse user hovers (open), then
   * clicks the `?` and it VANISHES: the pointer is already inside, so the toggle
   * can only run downwards. Caught by driving it: the bubble was hidden the
   * instant it was pressed.
   *
   * Hover and press are different intents and are stored separately. The bubble
   * shows when either is true, so a click while hovering pins it open and a
   * click on a touch screen — where nothing ever hovers — is still the way in.
   */
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const open = hovered || pinned
  return (
    <span className="af-im-hint" data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="af-im-hint-btn"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setPinned((v) => !v)}
        onFocus={() => setPinned(true)}
        onBlur={() => setPinned(false)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onKeyDown={(e) => {
          /* Escape closes it, which is the one keyboard behaviour a tooltip owes
             its user beyond opening. */
          if (e.key === 'Escape') setPinned(false)
        }}
      >
        ?
      </button>
      <span className="af-im-hint-bubble" role="tooltip" hidden={!open}>
        {children}
      </span>
    </span>
  )
}

/**
 * The short tag that rides on the pill itself — the slot the handoff draws as
 * "· Coming soon".
 *
 * ⚠ IT SAYS WHAT THE PROVIDER NEEDS, NOT WHETHER IT IS COMING. The handoff was
 * drawn when MFL, Fantrax and Fleaflicker were unbuilt; all six are live in this
 * repo (provider-ui-config.ts is the authority and every one of them is
 * `available: true`), so rendering "Coming soon" against them would be a
 * regression dressed as a design match. The slot is kept and given the fact that
 * is actually true at pick time: what you will be asked for.
 *
 * The pill row is a scanning surface — the full sentence still lands in the
 * context line under it and in the field help, so nothing is lost by keeping this
 * to three words.
 */
/**
 * The letter(s) in the brand circle.
 *
 * ⚠ `label.charAt(0)` GIVES FANTRAX AND FLEAFLICKER THE SAME MARK. Both are "F",
 * and they sit next to each other in the row — so the one visual cue meant to let
 * you find your platform at a glance pointed at two of them. The handoff draws
 * "FL" for Fleaflicker for exactly this reason. Only the ambiguous ones are
 * listed; everything else keeps its initial.
 */
/**
 * The name on the pill.
 *
 * ⚠ "MyFantasyLeague (MFL)" DOES NOT FIT A PILL, and on a 390px screen it did
 * not fit the CARD — the tag beside it ("· league ID + key") was pushed past the
 * right edge and clipped. Every other pill is one short word.
 *
 * Derived from the config label rather than hardcoded, so provider-ui-config
 * stays the single authority on naming: when a label carries a parenthetical
 * abbreviation, the pill shows the abbreviation and the full name still appears
 * wherever there is room for it (`providerLabel` in the field help, the account
 * note and the blocked strip all keep using it).
 */
function providerPillLabel(label: string): string {
  const abbreviation = /\(([^)]+)\)\s*$/.exec(label)
  return abbreviation?.[1]?.trim() || label
}

/*
 * Phase 4: what each platform's row on the first screen asks for, in two words. Everything not
 * named here asks for a league link (or its id), which is the row's fallback.
 */
const importMessages = defineMessages({
  en: {
    importLeague: 'Import this league',
    connectYahoo: 'Connect Yahoo',
    findLeagues: 'Find my leagues',
    checkLeague: 'Check my league',
    skip: 'Skip for now',
    where: 'Where do you play?',
    importedCount: 'Imported leagues',
    freshCount: 'Up to date',
    viewSync: 'View sync status',
    journey: 'League import',
    done: 'Done',
    onlyNew: (n: number): string => n + (n === 1 ? ' league to import' : ' leagues to import'),
    accounted: (n: number): string => n + ' already in AllFantasy',
    upToDate: 'All leagues found are already in AllFantasy.',
    openLeagues: 'View my leagues',
    historyError: 'We couldn’t check previous imports. Review the list before importing.',
    retryHistory: 'Try again',
    pick: 'Platform',
    link: 'Connect',
    review: 'Leagues',
    intro: 'Pick the platform you use to manage your league.',
    change: 'Change platform',
    selection: 'Choose which leagues to bring into AllFantasy.',
    teamCount: (count: number): string => count + ' teams',
    selectAll: 'Select all',
    clear: 'Clear',
    single: 'Preview',
    found: (n: number): string => 'We found ' + n + (n === 1 ? ' league' : ' leagues'),
    selected: (n: number, total: number): string => n + ' of ' + total + ' selected',
    searchLeagues: 'Search by league name',
    removed: 'Previously removed. Select to import again.',
    secretOption: 'Use a Fantrax Secret ID instead',
    secretHint: 'League link or Secret ID',
    csvOnly: 'CSV upload only for now',
    fantraxPausedTitle: 'Bring in a past Fantrax season',
    fantraxPausedSub: 'Live Fantrax leagues are unavailable right now.',
    fantraxPaused: 'Fantrax isn’t sharing live leagues with AllFantasy right now, so a league link or Secret ID won’t work. You can still upload a CSV export of a past NFL or college football season below.',
    fantraxCsv: 'Have a Fantrax CSV export? (optional — for past seasons)',
    fantraxCsvPaused: 'Upload a past season from a Fantrax CSV export',
    pickLeague: 'Pick at least one league',
    importSelected: (count: number): string => `Import ${count} ${count === 1 ? 'league' : 'leagues'}`,
    importingLeague: (current: number, total: number): string => `Importing league ${current} of ${total}…`,
    platform: 'Fantasy platform',
    leagueLink: 'League link',
    copyPaste: 'Copy-paste',
    comingSoon: 'Coming soon',
    startingFresh: 'Starting fresh?',
    create: 'Create a league',
    wrongAccount: 'Not the right account?',
    anotherPlatform: 'Look somewhere else',
    findHelp: 'Where do I find it?',
    sleeperTitle: 'Your Sleeper username',
    sleeperSub: 'We find every league on that account this season.',
    espnTitle: 'Paste your ESPN league link',
    espnSub: 'Or just the league ID number.',
    fantraxTitle: 'Paste your Fantrax league link',
    fantraxSub: 'Or just the league ID.',
    mflTitle: 'Paste your MFL league link',
    mflSub: 'Or just the league ID number.',
    fleaflickerTitle: 'Paste your Fleaflicker league link',
    fleaflickerSub: 'Or just the league ID number.',
    yahooTitle: 'Bring in your Yahoo league',
    yahooSub: 'Yahoo lists your leagues once you connect.',
    readOnly: 'Your original league stays exactly as it is. AllFantasy saves a read-only copy and never asks for your platform password.',
    // Work order 2026-12-12 §4.4: privacy policy §4.2's promise in its own terms. The owner kept that
    // promise rather than change the policy, so the two must stay in step.
    dataUse: 'We never use your league data to train models. To improve Chimmy we use only de-identified, combined usage.',
    dataUseLink: 'How we use data',
    choosePlatform: (name: string): string => `${name} — choose a different platform`,
    connect: (name: string): string => `Connect ${name}`,
    fieldLabel: (_provider: ImportProvider, label: string): string => label,
    username: 'Username',
    apiKey: 'League link + API key',
  },
  es: {
    importLeague: 'Importar esta liga',
    connectYahoo: 'Conectar Yahoo',
    findLeagues: 'Buscar mis ligas',
    checkLeague: 'Comprobar mi liga',
    skip: 'Omitir por ahora',
    where: '¿Dónde juegas?',
    importedCount: 'Ligas importadas',
    freshCount: 'Al día',
    viewSync: 'Ver sincronización',
    journey: 'Importar liga',
    done: 'Listo',
    onlyNew: (n: number): string => n + (n === 1 ? ' liga para importar' : ' ligas para importar'),
    accounted: (n: number): string => n + ' ya en AllFantasy',
    upToDate: 'Todas las ligas encontradas ya están en AllFantasy.',
    openLeagues: 'Ver mis ligas',
    historyError: 'No se pudieron comprobar tus importaciones. Revisa la lista antes de importar.',
    retryHistory: 'Reintentar',
    pick: 'Plataforma',
    link: 'Conectar',
    review: 'Ligas',
    intro: 'Elige la plataforma donde gestionas tu liga.',
    change: 'Cambiar plataforma',
    selection: 'Elige las ligas que quieres importar a AllFantasy.',
    teamCount: (count: number): string => count + ' equipos',
    selectAll: 'Seleccionar todo',
    clear: 'Borrar',
    single: 'Ver',
    found: (n: number): string => 'Encontramos ' + n + (n === 1 ? ' liga' : ' ligas'),
    selected: (n: number, total: number): string => n + ' de ' + total + ' seleccionadas',
    searchLeagues: 'Buscar por nombre de liga',
    removed: 'La eliminaste antes. Márcala para volver a importarla.',
    secretOption: 'Usar un ID secreto de Fantrax',
    secretHint: 'Enlace o ID secreto',
    csvOnly: 'Por ahora, solo archivo CSV',
    fantraxPausedTitle: 'Importa una temporada pasada de Fantrax',
    fantraxPausedSub: 'Las ligas en vivo de Fantrax no están disponibles ahora.',
    fantraxPaused: 'Fantrax no comparte ligas en vivo con AllFantasy en este momento, así que el enlace de la liga y el ID secreto no funcionarán. Aún puedes subir abajo un archivo CSV de una temporada pasada de la NFL o de fútbol americano universitario.',
    fantraxCsv: '¿Tienes un archivo CSV de Fantrax? (opcional, para temporadas pasadas)',
    fantraxCsvPaused: 'Sube una temporada pasada con un archivo CSV de Fantrax',
    pickLeague: 'Selecciona al menos una liga',
    importSelected: (count: number): string => `Importar ${count} ${count === 1 ? 'liga' : 'ligas'}`,
    importingLeague: (current: number, total: number): string => `Importando liga ${current} de ${total}…`,
    platform: 'Plataforma de fantasy',
    leagueLink: 'Enlace de la liga',
    copyPaste: 'Copiar y pegar',
    comingSoon: 'Próximamente',
    startingFresh: '¿Empiezas de cero?',
    create: 'Crear liga',
    wrongAccount: '¿Es otra cuenta?',
    anotherPlatform: 'Elegir otra plataforma',
    findHelp: '¿Dónde lo encuentro?',
    sleeperTitle: 'Tu usuario de Sleeper',
    sleeperSub: 'Buscaremos las ligas de esta temporada en esa cuenta.',
    espnTitle: 'Pega el enlace de tu liga de ESPN',
    espnSub: 'También puedes usar el número de liga.',
    fantraxTitle: 'Pega el enlace de tu liga de Fantrax',
    fantraxSub: 'También puedes usar el ID de la liga.',
    mflTitle: 'Pega el enlace de tu liga de MFL',
    mflSub: 'También puedes usar el número de liga.',
    fleaflickerTitle: 'Pega el enlace de tu liga de Fleaflicker',
    fleaflickerSub: 'También puedes usar el número de liga.',
    yahooTitle: 'Importa tu liga de Yahoo',
    yahooSub: 'Conecta tu cuenta para ver tus ligas.',
    readOnly: 'Importamos una copia de solo lectura. Tu liga original sigue igual y nunca te pediremos la contraseña.',
    dataUse: 'Nunca usamos los datos de tu liga para entrenar modelos. Para mejorar Chimmy solo usamos uso combinado y anonimizado.',
    dataUseLink: 'Cómo usamos los datos',
    choosePlatform: (name: string): string => `${name}: elige otra plataforma`,
    connect: (name: string): string => `Conecta ${name}`,
    fieldLabel: (provider: ImportProvider): string => provider === 'sleeper' ? 'Usuario de Sleeper' : 'Enlace o ID de la liga',
    username: 'Usuario',
    apiKey: 'Enlace y clave API',
  },
})

type ImportCopyKey = keyof typeof importMessages.en
type HeadlineKey<T extends string> = Extract<ImportCopyKey, `${string}${T}`>

const FIELD_HEADLINE_KEYS: Partial<Record<ImportProvider, { title: HeadlineKey<'Title'>; sub: HeadlineKey<'Sub'> }>> = {
  sleeper: { title: 'sleeperTitle', sub: 'sleeperSub' },
  espn: { title: 'espnTitle', sub: 'espnSub' },
  fantrax: { title: 'fantraxTitle', sub: 'fantraxSub' },
  mfl: { title: 'mflTitle', sub: 'mflSub' },
  fleaflicker: { title: 'fleaflickerTitle', sub: 'fleaflickerSub' },
  yahoo: { title: 'yahooTitle', sub: 'yahooSub' },
}

/**
 * 6a build rule 2: the read / never-do split IS the trust contract for the whole import flow, and
 * it has to appear on this first screen rather than being discovered later. It replaces the older
 * one-line promise, which said the same thing but only in the abstract — "we only read your league
 * history" does not tell anyone whether we can set their lineup.
 *
 * The two halves are deliberately concrete and symmetrical: every item on the right is a thing a
 * competitor's integration CAN do, which is what makes the left column mean anything.
 */
function ReadOnlyPromise() {
  return (
    <div className="af-im-trust">
      <div className="af-im-trust-col">
        <span className="af-label af-im-trust-read">
          What we read
          <Hint label="What we read from your league">
            Everything AllFantasy shows you is built from these. We re-read them on a schedule so
            your numbers stay current — and we read nothing else.
          </Hint>
        </span>
        <p className="af-im-trust-body">
          Teams · rosters · matchups · scoring settings · past seasons
        </p>
      </div>
      <div className="af-im-trust-col">
        <span className="af-label af-im-trust-never">What we never do</span>
        <p className="af-im-trust-body">
          Set lineups · make trades · post in chat · ask for your platform password
        </p>
      </div>
    </div>
  )
}

/**
 * ⚠ INDETERMINATE ON PURPOSE — THE HANDOFF'S DETERMINATE BAR CANNOT BE HONEST HERE.
 * /api/leagues/import/commit is synchronous: it returns the persisted league and
 * never a job id, so there is nothing to poll and no percentage that means
 * anything. The previous version animated a hardcoded 40% and "2 of 5", which is
 * an invented number on the one screen whose entire promise is that the data is
 * real. This says what is happening and admits it does not know how long.
 */
function Working({ label }: { label: string }) {
  return (
    <div className="af-im-working" role="status" aria-live="polite">
      <span className="af-im-spinner" aria-hidden />
      <span>{label}</span>
    </div>
  )
}

/**
 * ⚠ THESE PROPS ARE NOT DECORATION — THEY ARE THE PAGE'S EXISTING ENTRY POINTS.
 * /import is linked to with `?provider=`, `?username=`, `?leagueId=`/`?sourceId=`
 * and `?returnTo=` from the legacy funnel, the create-league flow and the
 * source-platform deep links. Rendering this screen without honouring them would
 * silently drop every one of those into a blank Sleeper form — the link would
 * still "work", it would just ignore what it was asked to do.
 */
/**
 * One `league_connected` push, from either import path.
 *
 * ⚠ `first_connection` IS BROWSER-SCOPED, NOT ACCOUNT-SCOPED. It answers "is this
 * the first league this BROWSER has connected", because nothing on this screen
 * knows whether the account already had leagues — ImportV4 takes no session and
 * no userId, and the commit response does not carry a total. It is right for the
 * common case (a new user importing on the device they signed up on) and wrong
 * for a returning user on a second device, who will be reported as activating
 * again. Making it truthful means sourcing a "leagues before this import" count
 * server-side; until then treat the activation number as an upper bound.
 */
const TRACKED_SPORTS = ['nfl', 'nba', 'nhl', 'mlb'] as const

/**
 * `sport` is a required field on league_connected, but DiscoveredLeague.sport is
 * an optional free string echoed back by the provider. Falling back to 'nfl' is
 * only a fallback for providers that omit sport on the response. Sleeper discovery
 * requests NFL and NBA, and its rows carry the actual provider sport.
 */
function toSport(raw: string | undefined): Sport {
  const value = (raw ?? '').trim().toLowerCase()
  return (TRACKED_SPORTS as readonly string[]).includes(value) ? (value as Sport) : 'nfl'
}

function trackLeagueConnected(args: {
  platform: ImportProvider
  sport?: string
  leagueCount: number
}): void {
  if (args.leagueCount < 1) return
  track({
    event: 'league_connected',
    platform: args.platform,
    sport: toSport(args.sport),
    league_count: args.leagueCount,
    first_connection: markOnce('league_connected:first'),
  })
}

/**
 * One event per gate answer on this screen, so a refused import can be counted. Before this,
 * an ESPN gate failure left no trace at all. posthog-js adds `$device_type` by itself, which is
 * what splits phone failures from desktop ones. Never send the league id or the error text.
 */
function trackImportGateResult(args: {
  provider: ImportProvider
  stage: 'preview' | 'commit'
  passed: boolean
  reasonCode: string | null
  espnConnected: boolean | null
}): void {
  posthog.capture('import_gate_result', {
    provider: args.provider,
    stage: args.stage,
    passed: args.passed,
    reason_code: args.reasonCode,
    espn_connected: args.provider === 'espn' ? args.espnConnected : null,
  })
}

export type ImportV4Props = {
  state?: ImportPreviewState
  defaultProvider?: ImportProvider
  initialAccount?: string
  initialLeagueSourceId?: string
  /** Where "not now" goes back to. Validated by the server as a relative path. */
  returnTo?: string
  /** Outcome of a Yahoo OAuth round-trip, read off the query by the server. */
  yahooError?: string
  /** Yahoo's own sentence, when it gave one. Far more useful than the code. */
  yahooErrorDesc?: string
  yahooConnected?: boolean
  /** This account may import from Yahoo even while it is coming soon for everyone else (owner preview). */
  yahooOpen?: boolean
  /** This account may also import the Yahoo sports still in preview (`previewSports`). */
  yahooAllSports?: boolean
  /** Fantrax is refusing our requests, so a league link or Secret ID cannot work (`isFantraxRefusingLeagues`). */
  fantraxPaused?: boolean
  /** The signed-in account's email, so the verify step can say where its link went. */
  viewerEmail?: string | null
  /** `/import?pairWith=` — this import is the other half of that AF league, which is preselected. */
  initialPairWith?: string
}

/**
 * The import step the server refused with VERIFICATION_REQUIRED, kept as a description rather than
 * a closure so "continue" re-runs it through the CURRENT callbacks instead of ones captured with
 * stale state. See ImportVerifyGate.
 */
type VerifyResume =
  | { k: 'discover'; identifier: string }
  | { k: 'preview'; sourceId: string; attest: boolean }
  | {
      k: 'commit'
      sourceId: string
      attested: boolean
      force: boolean
      claimTeamId: string | null
      espnRunBy?: EspnRunBy | null
    }
  | { k: 'bulk' }
  | { k: 'row'; sourceId: string }

/** Where the emailed link lands: this screen, already pointed at what was being imported. */
function verifyReturnTo(provider: ImportProvider, resume: VerifyResume, pairWith?: string): string {
  const qs = new URLSearchParams({ provider })
  if (resume.k === 'discover' && resume.identifier.trim()) qs.set('username', resume.identifier.trim())
  if (resume.k === 'preview' || resume.k === 'commit') qs.set('leagueId', resume.sourceId)
  if (pairWith) qs.set('pairWith', pairWith)
  return `/import?${qs.toString()}`
}

function importHeadline(title: string) {
  const split = title.lastIndexOf(' ')
  return split < 1 ? title : <>{title.slice(0, split)} <span className="af-flourish">{title.slice(split + 1)}</span></>
}

export function ImportV4({
  state,
  defaultProvider,
  initialAccount,
  initialLeagueSourceId,
  returnTo,
  yahooError,
  yahooErrorDesc,
  yahooConnected,
  yahooOpen = false,
  yahooAllSports = false,
  fantraxPaused = false,
  viewerEmail,
  initialPairWith,
}: ImportV4Props) {
  const language = useOptionalLanguage().language
  const copy = messagesFor(importMessages, language)
  const [provider, setProvider] = useState<ImportProvider>(defaultProvider ?? 'sleeper')
  const headline = provider === 'fantrax' && fantraxPaused
    ? { title: 'fantraxPausedTitle' as const, sub: 'fantraxPausedSub' as const }
    : FIELD_HEADLINE_KEYS[provider]
  const providerNote = headline && copy[headline.sub]
  /*
   * Phase 4 (simplify plan): the screen opens on ONE question, "Where do you play?", and the field
   * for that platform is a second screen. Anything that already names the platform skips the
   * question: a `?provider=` deep link (page.tsx passes `defaultProvider` only then), a prefilled
   * username or league id, a Yahoo round-trip, a design-preview state.
   */
  const hasPrefill = useRef(Boolean(initialAccount || initialLeagueSourceId))
  const [platformChosen, setPlatformChosen] = useState(
    Boolean(
      defaultProvider || initialAccount || initialLeagueSourceId || initialPairWith || yahooError || state,
    ),
  )
  const [connection, setConnection] = useState<Connection>('checking')
  const [sizeFilter, setSizeFilter] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [searchSeason, setSearchSeason] = useState('')
  const [filters, setFilters] = useState(clearFilters)
  const [matchedRows, setMatchedRows] = useState<DiscoveredLeague[]>([])
  const { history, pausedKnown, read: readHistory, canSync, refreshing } = useImportHistory()
  const [managing, setManaging] = useState(false)
  const tabsId = useHydrationSafeId('af-import-tabs')
  const refreshManagement = useCallback(() => readHistory(true, true), [readHistory])
  useEffect(() => {
    if (managing) void refreshManagement()
  }, [managing, refreshManagement])
  const [matchedCount, setMatchedCount] = useState(0)
  const choicePrefix = useHydrationSafeId('af-import-choice')
  const platformButton = useRef<HTMLButtonElement | null>(null)
  const fieldHeading = useRef<HTMLHeadingElement | null>(null)
  const moveFocus = useRef(false)
  const [account, setAccount] = useState(initialAccount ?? '')
  const [leagues, setLeagues] = useState<DiscoveredLeague[]>([])
  const [accountLabel, setAccountLabel] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>({ k: 'idle' })
  const [error, setError] = useState<string | null>(null)
  /* Search boxes for the two long lists. Each clears when its list is replaced. */
  const [leagueSearch, setLeagueSearch] = useState('')
  const [teamSearch, setTeamSearch] = useState('')
  /*
   * Cleared DURING the render that receives a new list, not in an effect after it. An effect runs
   * a moment after the list is already on screen, so a filter picked in that moment was wiped: the
   * list appeared, the Team count filter was set, and the late reset put it back to "all".
   */
  const [filtersClearedFor, setFiltersClearedFor] = useState(leagues)
  if (filtersClearedFor !== leagues) {
    setFiltersClearedFor(leagues)
    setLeagueSearch('')
    setFilters(clearFilters)
    setSizeFilter('')
    setSelectedOnly(false)
  }
  const previewSourceId = phase.k === 'preview' ? phase.sourceId : null
  useEffect(() => setTeamSearch(''), [previewSourceId])
  /* The step an unverified account was refused at, or null. Cleared by any other outcome. */
  const [verifyGate, setVerifyGate] = useState<VerifyResume | null>(null)
  /*
   * A PUBLIC ESPN league its commissioner already brought to AllFantasy, reached by a leaguemate with
   * no proof (the source id). The no-cookie "pick your team" import refuses it on purpose
   * (`LEAGUE_RUN_BY_COMMISSIONER` in espnPublicMemberImport.ts): that league is run by a person, and
   * a picked team proves nothing. What it needs is the same proof the commissioner gave, and on a
   * phone that is the team code. Once the code is on their team the preview's gate finds it, the
   * commit attaches them to their own team in the commissioner's copy
   * (`claimExistingLeagueForMember`), and nothing here is trusted on its own.
   */
  const [espnJoinProof, setEspnJoinProof] = useState<string | null>(null)
  const [verifyResuming, setVerifyResuming] = useState(false)
  /* Fantrax Secret ID: stored via the same encrypted `leagueAuth` row every other
     provider uses, never held in component state after it is saved. */
  const [fxSecret, setFxSecret] = useState('')
  const [fxSaving, setFxSaving] = useState(false)
  /*
   * 6b: whether ESPN is connected for this user, reported by the connect panel
   * below rather than fetched again here. `null` is "not yet known" and is
   * deliberately distinct from `false` — the panel is still asking, and claiming
   * "not connected" during that window is how a connected account gets told to
   * connect.
   */
  const [espnConnected, setEspnConnected] = useState<boolean | null>(null)
  /* The guided ESPN flow's last "Test connection" answer; it labels the cookie step below. */
  const [espnCheck, setEspnCheck] = useState<EspnLeagueCheckStatus>({ k: 'idle' })
  /* The ESPN cookie door opens itself once the league check says this league needs cookies. */
  const espnDoorRef = useRef<HTMLDetailsElement | null>(null)
  useEffect(() => {
    if (espnCheck.k === 'needs_cookies' || espnCheck.k === 'cookies_rejected') {
      if (espnDoorRef.current) espnDoorRef.current.open = true
    }
  }, [espnCheck.k])

  /* What this account can import from, which for Yahoo can be ahead of the public flag. */
  const isOpen = useCallback(
    (p: ImportProvider) => isImportProviderAvailable(p) || (p === 'yahoo' && yahooOpen),
    [yahooOpen],
  )
  const selectable = isOpen(provider)
  /* Copy-paste is its own rollout: it can be open while Yahoo is coming soon, and the tile is then pickable. */
  const yahooCopyPasteEnabled = useYahooCopyPasteEnabled()
  // Keep the config order within each group. A copy-paste option is usable too.
  const canPick = (opt: (typeof IMPORT_PROVIDER_UI_OPTIONS)[number]) =>
    isOpen(opt.provider) || (opt.provider === 'yahoo' && yahooCopyPasteEnabled)
  const { sorted: platforms, recommended } = orderPlatforms(IMPORT_PROVIDER_UI_OPTIONS, history ?? [], canPick)
  const hints: Partial<Record<ImportProvider, string>> = {
    sleeper: copy.username,
    mfl: copy.apiKey,
    fantrax: fantraxPaused ? copy.csvOnly : copy.secretHint,
  }
  const fantraxNotice = provider === 'fantrax' && fantraxPaused
  const yahooViaPaste = provider === 'yahoo' && !selectable && yahooCopyPasteEnabled
  // Provider display name comes from the shared config, never a local literal — the same
  // reason availability does (see the header note).
  const providerLabel = getImportProviderLabel(provider)
  const pastedProvider = detectProviderFromLink(account)
  const field = FIELD_BY_PROVIDER[provider]
  const canDiscover = supportsImportProviderDiscovery(provider) || (provider === 'yahoo' && yahooOpen)
  /*
   * ⚠ FANTRAX'S DISCOVERED ROWS ARE TEAMS IN ONE LEAGUE, NOT LEAGUES, so every
   * affordance that assumes "these are independent things you might want several
   * of" is wrong here: the tick boxes, the Import-all button and the "Leagues we
   * found" heading. Picking two teams would import the same league twice, once
   * attributed to someone else.
   */
  const rowsAreTeams = provider === 'fantrax'
  // Yahoo has no identifier at all; Sleeper falls back to the linked account.
  const usesConnectedAccount = provider === 'yahoo'

  /*
   * ⚠ MUST BE STABLE, AND THIS IS NOT A STYLE PREFERENCE. The panel's status
   * fetch is a `useCallback` that closes over this prop and is driven by a
   * `useEffect` keyed on it. An inline arrow gets a new identity every render, so
   * the effect would re-fire, set state, re-render, and re-fire — an unbounded
   * loop of GETs against /api/league/auth. `useCallback` with no deps is the
   * whole fix.
   */
  const handleEspnConnectedChange = useCallback((connected: boolean) => {
    setEspnConnected(connected)
  }, [])

  /*
   * The discovered Sleeper handle belongs to a DIFFERENT AllFantasy login (discover reports it).
   * Every preview of these leagues would then refuse with "Link your Sleeper account" — advice this
   * login cannot follow — so the list says what actually works before anyone presses Import.
   */
  const [handleLinkedElsewhere, setHandleLinkedElsewhere] = useState(false)

  /*
   * ⚠ ONLY THE LATEST LOOKUP MAY WRITE TO THE SCREEN. Lookups resolve in any order, so without this a
   * slow "not found" for the username typed first could land after the leagues for the corrected one
   * and replace them. `runDiscover` and `reset` advance it; a result whose number is old is dropped.
   */
  const discoverSeq = useRef(0)

  const reset = useCallback(() => {
    setFxSecret('')
    hasPrefill.current = false
    setSearchSeason('')
    discoverSeq.current += 1
    setMatchedCount(0)
    setMatchedRows([])
    setBulkDone(false)
    setBulkStatus({})
    setBulkMessage({})
    setLeagues([])
    setHandleLinkedElsewhere(false)
    setAccountLabel(null)
    setPhase({ k: 'idle' })
    setError(null)
  }, [])

  /**
   * ⚠ RETURNS TO THE DISCOVERED LIST INSTEAD OF DISCARDING IT. `reset` clears
   * `leagues`, which is right when there is nothing to go back to — but every exit
   * from the single-league panels used it, so finishing (or abandoning) ONE league
   * threw away the other fifty-four and forced a re-discovery to reach the next.
   * That is the whole cost of "do those individually": a bulk run over 55 Sleeper
   * leagues leaves a dozen needing confirmation, and each one meant retyping the
   * username and waiting out discovery again.
   *
   * Used only where a list actually exists; the callers fall back to `reset`
   * otherwise, so the no-list behaviour is unchanged.
   */
  const backToList = useCallback(() => {
    setPhase({ k: 'idle' })
    setError(null)
  }, [])

  const runDiscover = useCallback(
    async (identifier: string) => {
      setError(null)
      setLeagues([])
      setHandleLinkedElsewhere(false)
      setMatchedCount(0)
      setMatchedRows([])
      setPhase({ k: 'discovering' })
      const seq = ++discoverSeq.current
      const res = await discoverProviderLeagues(provider, identifier, {
        sport: provider === 'sleeper' || provider === 'yahoo' ? 'all' : 'nfl',
        ...(provider === 'sleeper' && searchSeason ? { season: searchSeason } : {}),
      })
      if (seq !== discoverSeq.current) return
      if (!res.ok && res.verificationRequired) {
        setVerifyGate({ k: 'discover', identifier })
        setPhase({ k: 'idle' })
        return
      }
      setVerifyGate(null)
      if (!res.ok) {
        // The service already translates the gate's codes into sentences a person
        // can act on ("Connect Yahoo in League Sync…"), so it is surfaced as-is.
        const message = res.error || 'We could not look up leagues for that account.'
        /**
         * Yahoo takes no identifier, so "not connected yet" is not a mistake the user
         * made -- it is simply the next step, and the only next step. Rendering that
         * sentence with a second link to click turned connecting Yahoo into a
         * three-screen errand: pick Yahoo, press Connect, read an error, press
         * another Connect. Send them straight to Yahoo instead.
         *
         * Only for yahoo: Sleeper and ESPN failures are genuinely actionable on this
         * screen (wrong username, expired ESPN cookie), so those still surface.
         */
        /*
         * ⚠ AND NOT WHEN WE HAVE JUST COME BACK FROM YAHOO. Without that guard
         * this is a loop, and it is the loop that was reported as "I press
         * connect yahoo and nothing happens":
         *
         *   press Connect → discovery fails → this redirects to Yahoo → Yahoo
         *   already holds consent so it returns immediately → /import renders
         *   with ?success=yahoo_connected → identical screen → press again.
         *
         * Production request logs showed the whole circuit: a 502 from
         * /api/leagues/import/discover, then 307s through /api/auth/yahoo and
         * /api/league/yahoo/callback, then /import, repeating. A real error,
         * reported eight times, and never once rendered — because the redirect
         * fired before anything could be shown.
         *
         * Once they are back with a connection in hand, the honest move is to
         * show what Yahoo said and let them choose.
         */
        if (provider === 'yahoo' && needsConnectionSetup(message) && !yahooConnected) {
          window.location.href = YAHOO_CONNECT_HREF
          return
        }
        setError(message)
        setPhase({ k: 'idle' })
        return
      }
      const payload = res.data as {
        leagues?: DiscoveredLeague[]
        accountLabel?: string
        handleLinkedElsewhere?: boolean
        warning?: string
      }
      const found = payload?.leagues ?? []
      const existing = await readHistory()
      if (seq !== discoverSeq.current) return
      const { pending, matched } = splitDiscovered(provider, found, existing ?? [])
      setMatchedRows(found.filter(row => !pending.includes(row)))
      setMatchedCount(matched)
      setLeagues(pending)
      setHandleLinkedElsewhere(provider === 'sleeper' && payload?.handleLinkedElsewhere === true)
      setExcluded(initialSelection(provider, pending))
      setAccountLabel(payload?.accountLabel ?? (provider === 'sleeper' ? identifier : null))
      /*
       * ⚠ A LOOKUP THAT SUCCEEDED AND FOUND NOTHING USED TO RENDER AS NOTHING.
       * This branch cleared the error, set an empty list and returned to idle, so
       * pressing the button repainted the screen identically — no leagues, no
       * message, no failure. Reported live as "I click connect yahoo and nothing
       * happens", with Yahoo connected the whole time and the button working
       * exactly as written.
       *
       * ⚠ ONLY ON THE EXPLICIT PRESS. The lookup that runs on provider select is
       * deliberately silent (see the effect below) — nobody asked it a question,
       * so it has no answer to report. Speaking there would greet someone with an
       * error for a screen they had only just opened.
       */
      if (payload?.warning) setError(payload.warning)
      else if (found.length === 0) setError(emptyDiscoveryMessage(provider, yahooAllSports))
      setPhase({ k: 'idle' })
    },
    [provider, yahooConnected, readHistory, searchSeason, yahooAllSports]
  )

  /*
   * Sleeper (linked account) and Yahoo (connected OAuth) can list leagues with no
   * input at all, so the lookup runs on selection rather than making someone press
   * a button that needs nothing from them. A failure here is silent by design — it
   * usually means "not connected yet", which is not an error until they ask.
   */
  useEffect(() => {
    // A refusal for the previous provider says nothing about this one.
    setVerifyGate(null)
    // A saved account must never choose a platform on behalf of a returning manager.
    if (!platformChosen || hasPrefill.current) return
    if (!isOpen(provider) || !canDiscover) return
    let cancelled = false
    const seq = discoverSeq.current
    void discoverProviderLeagues(provider, '', { sport: provider === 'sleeper' || provider === 'yahoo' ? 'all' : 'nfl' }).then(async (res) => {
      // An explicit lookup started since then owns the screen now.
      if (cancelled || seq !== discoverSeq.current) return
      /*
       * ⚠ THE ONE FAILURE THAT IS NOT SILENT HERE. "Usually not connected yet" (below) is not this:
       * a linked Sleeper account that has not confirmed its email is refused BEFORE discovery, so
       * staying quiet showed an empty list to exactly the people who had done everything right
       * except one step — and nothing on screen said which.
       */
      if (!res.ok && res.verificationRequired) {
        setVerifyGate({ k: 'discover', identifier: '' })
        return
      }
      if (!res.ok) return
      const payload = res.data as { leagues?: DiscoveredLeague[]; accountLabel?: string; warning?: string; account?: { accountIdentifier?: string } }
      const linked = payload?.account?.accountIdentifier
      if (provider === 'sleeper' && linked) setAccount(value => value || linked)
      if (payload?.warning) setError(payload.warning)
      if (!payload?.leagues?.length) return
      const existing = await readHistory()
      if (cancelled || seq !== discoverSeq.current) return
      const { pending, matched } = splitDiscovered(provider, payload.leagues, existing ?? [])
      setMatchedRows(payload.leagues.filter(row => !pending.includes(row)))
      setMatchedCount(matched)
      setLeagues(pending)
      setExcluded(initialSelection(provider, pending))
      setAccountLabel(payload.accountLabel ?? linked ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [provider, platformChosen, readHistory, isOpen, canDiscover])

  /*
   * ⚠ A DEEP LINK CARRYING A LEAGUE ID GOES STRAIGHT TO PREVIEW, ONCE. That link
   * is someone clicking "import this league" from somewhere else; making them
   * re-find it in a discovery list would discard the only thing the link knew.
   * The ref guard matters because `runPreview` is rebuilt whenever provider
   * changes, and re-firing would restart a preview the user had already moved on
   * from.
   */
  /*
   * ⚠ "NOTHING HAPPENS" WAS THIS, AND THE IMPORT HAD ALREADY WORKED.
   *
   * Every outcome of an action on this screen — the confirmation prompt, "Ready to
   * import", and "Imported" — renders near the BOTTOM of a very long page, below the
   * provider grid, the input, the trust panels and a discovered-league list that can
   * run to a dozen rows. The button that triggers them is far above. So pressing
   * "Import this league" swapped one off-screen panel for another and, from where the
   * page was scrolled, looked like nothing at all.
   *
   * Confirmed against production: a Fantrax league imported successfully — 12 teams,
   * an `import_runs` row, a `leagues` row — while the person who pressed the button
   * was told nothing and reasonably concluded it had failed.
   *
   * Only one of these phases is mounted at a time, so a single ref is enough.
   */
  const outcomeRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (phase.k !== 'attest' && phase.k !== 'preview' && phase.k !== 'done') return
    /* `block: 'center'` rather than 'start': these panels are short, and centring them
       keeps the discovered list visible above so the screen still reads as one flow. */
    outcomeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [phase.k])

  /*
   * ⚠ AN ERROR THE USER CANNOT SEE IS NOT AN ERROR MESSAGE. The failure panel lives
   * in the picker card at the TOP of the page, while the row you pressed can be far
   * below it — the discovered list is as long as the account is deep.
   *
   * Found running a real Sleeper account against staging: `theciege24` returns 55
   * leagues, the page is ~10,800px tall, and a preview failure on a row near the
   * bottom rendered its explanation roughly nine thousand pixels above the click.
   * The button appeared to do nothing. The stubbed fixtures never showed this
   * because three fake leagues fit on one screen.
   *
   * Centred rather than 'start' for the same reason the outcome panels are: it keeps
   * the surrounding context visible so the screen still reads as one flow.
   */
  const errorRef = useRef<HTMLDivElement | null>(null)
  /* An ESPN error that says "connect ESPN" points at the cookie door, so open it. */
  useEffect(() => {
    if (provider === 'espn' && error && needsConnectionSetup(error) && espnDoorRef.current) {
      espnDoorRef.current.open = true
    }
  }, [error, provider])
  useEffect(() => {
    if (!error) return
    errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [error])

  // Keep the progress indicator in view, including on a long list after a manual search.
  const reviewRef = useRef<HTMLHeadingElement | null>(null)
  useEffect(() => {
    if (!leagues.length && !matchedCount) return
    if (reviewRef.current?.closest('[hidden]')) return
    reviewRef.current?.focus({ preventScroll: true })
    reviewRef.current?.closest('.af-im-workspace')?.scrollIntoView?.({ block: 'start' })
  }, [leagues, matchedCount])

  const deepLinked = useRef(false)

  /*
   * Edits from the review panel. A ref as well as state: the commit can be re-entered from the
   * verification and attestation gates, long after the panel has unmounted, and the edits must
   * still travel with it.
   */
  const reviewOverridesRef = useRef<ImportReviewOverrides | null>(null)
  const [reviewState, setReviewState] = useState<ImportReviewState | null>(null)
  const onReviewStateChange = useCallback((next: ImportReviewState) => {
    reviewOverridesRef.current = next.overrides
    setReviewState(next)
  }, [])
  /*
   * The league type the commissioner picked on the confirm screen; null means "keep what we detected".
   * A ref for the same reason as the review edits above: the commit can be re-entered from a gate.
   */
  const leagueTypeChoiceRef = useRef<string | null>(null)
  const [leagueTypeChoice, setLeagueTypeChoiceState] = useState<string | null>(null)
  const setLeagueTypeChoice = useCallback((next: string | null) => {
    leagueTypeChoiceRef.current = next
    setLeagueTypeChoiceState(next)
  }, [])
  /*
   * The other half of a C2C / devy league, picked on the same screen. A ref for the same reason: the
   * commit can be re-entered from a gate. Only sent while the question is on screen (see the effect
   * by the picker), so switching the type away from C2C cannot link a league nobody is looking at.
   */
  const otherHalfRef = useRef<OtherHalfChoice>(NO_OTHER_HALF)
  const [otherHalf, setOtherHalfState] = useState<OtherHalfChoice>(NO_OTHER_HALF)
  const setOtherHalf = useCallback((next: OtherHalfChoice) => {
    otherHalfRef.current = next
    setOtherHalfState(next)
  }, [])
  const askOtherHalf =
    phase.k === 'preview' && phase.review
      ? asksForOtherHalf({
          leagueType: leagueTypeChoice ?? phase.review.league.leagueType,
          sport: phase.review.league.sport,
          pairWith: initialPairWith ?? null,
        })
      : false
  useEffect(() => {
    if (phase.k === 'preview' && !askOtherHalf && otherHalfRef.current.kind !== 'none') setOtherHalf(NO_OTHER_HALF)
  }, [phase.k, askOtherHalf, setOtherHalf])
  /*
   * "Had your rookie draft?" — for a league type with one, asked only when the platform cannot say
   * (lib/dynasty-core/rookieDraftDone.ts). Null is unanswered and sends nothing. A ref for the gates.
   */
  const rookieDraftDoneRef = useRef<boolean | null>(null)
  const [rookieDraftDone, setRookieDraftDoneState] = useState<boolean | null>(null)
  const setRookieDraftDone = useCallback((next: boolean | null) => {
    rookieDraftDoneRef.current = next
    setRookieDraftDoneState(next)
  }, [])
  const showRookieDraft =
    phase.k === 'preview' && phase.review ? hasRookieDraft(leagueTypeChoice ?? phase.review.league.leagueType) : false
  const askRookieDraft = showRookieDraft && phase.k === 'preview' && !phase.review?.league.rookieDraftFromPlatform
  useEffect(() => {
    if (phase.k === 'preview' && !askRookieDraft && rookieDraftDoneRef.current !== null) setRookieDraftDone(null)
  }, [phase.k, askRookieDraft, setRookieDraftDone])

  const runPreview = useCallback(
    async (sourceId: string, attest = false) => {
      setError(null)
      reviewOverridesRef.current = null
      setReviewState(null)
      setLeagueTypeChoice(null)
      setOtherHalf(NO_OTHER_HALF)
      setRookieDraftDone(null)
      setPhase({ k: 'previewing', sourceId })
      const res = await fetchImportPreview(
        provider,
        sourceId,
        attest ? { accepted: true } : undefined,
        { allowPreviewOnly: true },
      )
      if (!res.ok && res.verificationRequired) {
        setVerifyGate({ k: 'preview', sourceId, attest })
        setPhase({ k: 'idle' })
        return
      }
      setVerifyGate(null)
      if (!res.ok) {
        trackImportGateResult({
          provider,
          stage: 'preview',
          passed: false,
          reasonCode: res.code ?? null,
          espnConnected,
        })
        if (res.requiresAttestation) {
          setPhase({
            k: 'attest',
            sourceId,
            message: res.error || 'Confirm you want to import this league.',
          })
          return
        }
        setError(res.error || 'We could not read that league.')
        setPhase({ k: 'idle' })
        return
      }
      const payload = res.data as {
        league?: { name?: string }
        // `unknown`, not `PreviewCoverage`: asserting the shape here would defeat the validation
        // in `readPreviewCoverage`, which exists precisely because this crossed a network.
        dataQuality?: { coverageNarrative?: unknown; coverageSummary?: unknown }
        importable?: boolean
        importBlockedReason?: unknown
        managers?: unknown
        commissionerConfirmable?: unknown
        review?: unknown
      }
      trackImportGateResult({
        provider,
        stage: 'preview',
        passed: payload?.importable !== false,
        reasonCode: payload?.importable === false ? 'PREVIEW_ONLY' : null,
        espnConnected,
      })
      /* A public ESPN league with no proof of membership can still be joined by picking a team —
         after the user says they are not its commissioner. See `ESPN_RUN_BY_OPTIONS`. */
      const espnPickable = provider === 'espn' && payload?.importable === false
      const teams =
        PICKS_TEAM_ON_PREVIEW.includes(provider) || espnPickable ? readPreviewTeams(payload?.managers) : []
      setPhase({
        k: 'preview',
        sourceId,
        leagueName: payload?.league?.name?.trim() || 'Your league',
        attested: attest,
        teams: teams.length > 0 ? teams : null,
        claimTeamId: null,
        espnRunBy: null,
        coverageRows: readPreviewCoverageRows(payload?.dataQuality?.coverageSummary),
        canConfirmCommissioner: payload?.commissionerConfirmable === true,
        // Only an explicit `false` blocks. A missing field is an ordinary, importable preview.
        importBlockedReason:
          payload?.importable === false
            ? (typeof payload.importBlockedReason === 'string' && payload.importBlockedReason.trim()) ||
              'Connect this account before importing this league.'
            : null,
        /*
         * Read defensively and default to null rather than to an empty summary. The field was
         * added 2026-09-11; a preview served by an older build has no `dataQuality.coverageNarrative`,
         * and inventing `{ missing: [], partial: [] }` for it would claim a complete import on the
         * strength of a missing field.
         */
        coverage: readPreviewCoverage(payload?.dataQuality?.coverageNarrative),
        review: readImportReview(payload?.review),
      })
    },
    [provider, espnConnected, setLeagueTypeChoice]
  )

  useEffect(() => {
    if (!initialLeagueSourceId || deepLinked.current) return
    if (!isOpen(provider)) return
    deepLinked.current = true
    void runPreview(initialLeagueSourceId)
  }, [initialLeagueSourceId, provider, runPreview, isOpen])

  const [bulkRunning, setBulkRunning] = useState(false)
  const [bulkDone, setBulkDone] = useState(false)
  const [bulkStatus, setBulkStatus] = useState<Record<string, BulkStatus>>({})
  const runCommit = useCallback(
    async (
      sourceId: string,
      attested: boolean,
      force = false,
      claimTeamId: string | null = null,
      espnRunBy: EspnRunBy | null = null,
    ) => {
      setError(null)
      setPhase({ k: 'committing', sourceId })
      /* Same reasoning as `importOneLeague`: a previously-deleted row is only
         importable once the user has ticked it, so reaching here carries their
         confirmation and it must be forwarded. */
      const confirmReimportOfDeleted = leagues.some(
        (l) => l.sourceId === sourceId && l.previouslyDeleted,
      )
      const res = await submitImportCreation(
        provider,
        sourceId,
        '',
        attested ? { accepted: true } : undefined,
        force ||
          confirmReimportOfDeleted ||
          claimTeamId ||
          espnRunBy ||
          reviewOverridesRef.current ||
          leagueTypeChoiceRef.current ||
          pairWithLeagueIdFor(otherHalfRef.current) ||
          rookieDraftDoneRef.current !== null
          ? {
              ...(force ? { force: true } : {}),
              ...(confirmReimportOfDeleted ? { confirmReimportOfDeleted: true } : {}),
              ...(claimTeamId ? { claimSourceTeamId: claimTeamId } : {}),
              ...(espnRunBy ? { espnLeagueRunBy: espnRunBy } : {}),
              ...(reviewOverridesRef.current ? { reviewOverrides: reviewOverridesRef.current } : {}),
              ...(leagueTypeChoiceRef.current ? { leagueType: leagueTypeChoiceRef.current } : {}),
              ...(pairWithLeagueIdFor(otherHalfRef.current)
                ? { pairWithLeagueId: pairWithLeagueIdFor(otherHalfRef.current) }
                : {}),
              ...(rookieDraftDoneRef.current !== null ? { rookieDraftDone: rookieDraftDoneRef.current } : {}),
            }
          : undefined
      )
      if (!res.ok && res.verificationRequired) {
        setVerifyGate({ k: 'commit', sourceId, attested, force, claimTeamId, espnRunBy })
        setPhase({ k: 'idle' })
        return
      }
      setVerifyGate(null)
      trackImportGateResult({
        provider,
        stage: 'commit',
        passed: res.ok,
        reasonCode: res.ok ? null : (res.code ?? null),
        espnConnected,
      })
      if (!res.ok) {
        /**
         * ⚠ COMMIT CAN DEMAND AN ATTESTATION THAT PREVIEW DID NOT. The commit route
         * passes `requireCommissioner: true`; preview does not. Its comment calls
         * that a no-op for non-Sleeper providers, but it is not: checkEspn returns
         * `isCommissioner: undefined` whenever the viewer is absent from ESPN's own
         * commissioner list, and undefined is not false -- the gate asks for the
         * attestation instead.
         *
         * runPreview has always routed that to the confirm panel. This did not, so
         * an ESPN member who is not a detected commissioner reached "Ready to
         * import", pressed the button, and was returned to an empty screen with a
         * sentence they could not act on -- the confirm panel they needed only ever
         * appeared on the preview path. Observed in production: preview 200, commit
         * 403, no league created.
         */
        if (res.requiresAttestation) {
          setPhase({
            k: 'attest',
            sourceId,
            message: res.error || 'Confirm you are authorized to import this league.',
            claimTeamId,
          })
          return
        }
        if (provider === 'espn' && res.code === 'LEAGUE_RUN_BY_COMMISSIONER') {
          /*
           * Their invite link landed them here, and this used to end with "ask them for the invite
           * link" — the link they had just used. Re-open the preview in join mode instead; the
           * team-code panel below takes it from there.
           */
          setEspnJoinProof(sourceId)
          await runPreview(sourceId, attested)
          return
        }
        setError(res.error || 'We could not finish that import.')
        setPhase({ k: 'idle' })
        return
      }
      const data = res.data as unknown as {
        leagueId?: string
        name?: string
        league?: { id: string; name: string }
        historicalBackfill?: unknown
        /* The persist reports whether this run actually wrote anything, or matched an
           already-completed import and returned it untouched. */
        existed?: boolean
        league_existed?: boolean
        skipped?: boolean
        joinedExisting?: boolean
        joinedAs?: 'co_owner' | 'viewer' | null
        pastedCopyNowLive?: boolean
        pairLink?: { ok: boolean; otherName?: string | null; error?: string } | null
      }
      const leagueId = data?.leagueId || data?.league?.id || ''
      /*
       * Keeps the discovered list truthful for anyone who goes back to it. A league
       * confirmed one-by-one after a bulk run is imported now, and leaving its row
       * reading "Needs your confirmation" would invite a second, pointless pass over
       * work already done. Harmless when there is no list — nothing reads the map.
       */
      setBulkStatus((prev) => (prev[sourceId] ? { ...prev, [sourceId]: data?.skipped || (data?.existed ?? data?.league_existed) ? 'exists' : 'done' } : prev))

      /*
       * ⚠ `res.ok` IS NOT "A LEAGUE WAS CONNECTED". The persist returns 200 for an
       * idempotent replay too, and reports it as existed/skipped — the same
       * distinction the block below already relies on for its copy. Counting
       * those as conversions is the production bug recorded further down this
       * file, where 33 leagues reported imported and zero were, wired straight
       * into an ad platform's optimiser. Only a run that actually wrote is a
       * `league_connected`.
       */
      const wroteSomething = !data?.skipped && !(data?.existed ?? data?.league_existed)
      if (wroteSomething) {
        trackLeagueConnected({
          platform: provider,
          sport: leagues.find((l) => l.sourceId === sourceId)?.sport,
          leagueCount: 1,
        })
      }

      if (bulkDone && bulkStatus[sourceId] === 'needs-attestation') {
        setPhase({ k: 'idle' })
        void readHistory(true)
        return
      }
      setPhase({
        k: 'done',
        leagueId,
        leagueName: data?.name || data?.league?.name || 'Your league',
        sport: leagues.find((l) => l.sourceId === sourceId)?.sport ?? null,
        backfilled: Boolean(data?.historicalBackfill),
        seasonsImported: readBackfillOutcome(data?.historicalBackfill).seasonsImported,
        sourceId,
        attested,
        existed: Boolean(data?.existed ?? data?.league_existed),
        /* Only a short-circuited run means "nothing was re-read". A forced re-import
           still reports existed:true, because the league does still exist. */
        skipped: Boolean(data?.skipped),
        joinedExisting: Boolean(data?.joinedExisting),
        joinedAs: data?.joinedAs === 'co_owner' || data?.joinedAs === 'viewer' ? data.joinedAs : null,
        pastedCopyNowLive: data?.pastedCopyNowLive === true,
        pairLink: data?.pairLink
          ? data.pairLink.ok
            ? { ok: true, otherName: data.pairLink.otherName ?? null }
            : { ok: false, error: data.pairLink.error || 'We couldn’t link the other half.' }
          : null,
        importOtherHalfNext: otherHalfRef.current.kind === 'later' && !data?.joinedExisting,
      })
    },
    // `leagues` is read for the deleted-league confirmation; see importOneLeague.
    // `leagues` joins the deps for the sport lookup above. Safe: runCommit is
    // referenced only from onClick handlers, never from an effect's dep array,
    // so a new identity per discovery re-runs nothing.
    [provider, leagues, espnConnected, runPreview, bulkDone, bulkStatus, readHistory]
  )

  /**
   * ── Bulk import ("Import all") ──────────────────────────────────────────────
   *
   * Restores a capability the previous flow had and this screen shipped without:
   * components/unified-import-ui/LeagueImportFlow.tsx has had `runBulkImport`
   * throughout. Someone with 55 discovered Sleeper leagues had to press Import 55
   * times here.
   *
   * ⚠ SEQUENTIAL, THROUGH THE SAME COMMIT CALL AS A SINGLE IMPORT. Not a new
   * endpoint and not a parallel fan-out: identical commissioner gate, identical
   * normalisation and backfill. Running these concurrently would multiply provider
   * calls and races for no benefit the user can see.
   *
   * ⚠ EVERY OUTCOME IS REPORTED. imported / already imported / needs commissioner
   * confirmation / failed. A league already present is NOT an error and is never
   * overwritten -- reporting it as failed would push people to re-import leagues
   * that are already fine.
   */
  /**
   * The structured per-league outcome `importOneLeague`/`runBulkImport` hand back.
   * `leagueId` here is the PROVIDER's (source) league id being processed — the only
   * per-league identifier that exists before a commit succeeds, and what this whole
   * bulk loop is already keyed by as `sourceId`. It is NOT this app's own League.id;
   * that only exists once `status` is 'done' or 'exists', and is already available on
   * a successful response as `data.league.id` for whoever needs it there.
   */
  interface BulkLeagueResult {
    leagueId: string
    status: BulkStatus
    reason: string | null
    /** Refused because the account is unverified — true of every row, so the run stops. */
    verificationRequired?: boolean
  }

  /**
   * ── Bulk pacing ──────────────────────────────────────────────────────────────
   *
   * Before this, the loop fired the next commit the instant the previous one
   * resolved — no gap at all. `BULK_IMPORT_PACING_MS` puts a small floor under
   * every iteration; `BULK_IMPORT_PROVIDER_BACKOFF_MS` replaces that floor with a
   * longer one specifically after a 'provider-unavailable' result (429 or 5xx),
   * since that is the one outcome pacing can actually fix — the provider told us
   * to slow down, and pressing on immediately just spends the next league's
   * attempt on the same rate limit.
   *
   * ⚠ NOT SLEEPER'S OWN ~60s ADVICE (`describeSleeperUnavailable` in
   * SleeperLeagueFetchService.ts). That guidance is for a person reading one error
   * and deciding when to press retry by hand. This loop is driven by a screen
   * someone is actively watching mid-run; a full minute of dead air per
   * rate-limited league in a 55-league bulk import reads as hung, not polite. A
   * few seconds is still a real, directionally-correct slowdown without turning an
   * interactive import into an unattended one.
   */
  const BULK_IMPORT_PACING_MS = 350
  const BULK_IMPORT_PROVIDER_BACKOFF_MS = 4_000
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))


  /**
   * The server's own sentence for each league that did not go through, keyed by
   * sourceId. Two consumers, and a row is only ever one of the two:
   *   - `needs-attestation` → the attestation panel's prompt, so it reads "you're a
   *     verified member of this league (not its commissioner)…" instead of a generic
   *     line.
   *   - `failed` → the reason, surfaced on the row so "Retry" is an informed choice
   *     rather than a coin flip. A league that failed because it does not exist will
   *     fail identically every time, and the row should say so.
   */
  const [bulkMessage, setBulkMessage] = useState<Record<string, string>>({})

  /*
   * ── Which discovered leagues to bring in (handoff 4d) ──────────────────────
   *
   * The design puts a checkbox on every row and labels the button with the live
   * count. This sits ON TOP of the bulk machinery below rather than replacing
   * it: same sequential `submitImportCreation` loop, same per-league outcome
   * reporting, just over a chosen subset instead of everything.
   *
   * Sleeper starts with an explicit selection. Other providers retain their
   * defaults, excluding previously deleted leagues until explicitly picked.
   */
  const [excluded, setExcluded] = useState<Record<string, true>>({})
  const selectedLeagues = leagues.filter((l) => !excluded[l.sourceId])

  const toggleLeague = useCallback((sourceId: string) => {
    setExcluded((prev) => {
      const next = { ...prev }
      if (next[sourceId]) delete next[sourceId]
      else next[sourceId] = true
      return next
    })
  }, [])

  /**
   * One league through the commit call, with its row updated in place.
   *
   * ⚠ SHARED BY THE BULK LOOP AND THE PER-ROW RETRY ON PURPOSE. These two must
   * classify an outcome identically — a retry that read `res.ok` as "imported"
   * where the bulk loop knows better would report a league as freshly imported
   * when it was an idempotent replay, which is exactly the bug the `existed`
   * check below exists to prevent. One function, so they cannot drift.
   */
  const importOneLeague = useCallback(
    async (sourceId: string): Promise<BulkLeagueResult> => {
      setBulkStatus((prev) => ({ ...prev, [sourceId]: 'importing' }))
      /*
       * A row the user had deleted only reaches here because they ticked it —
       * such rows start unticked (see `defaultExclusionsFor`). So reaching this
       * line IS the confirmation, and it has to be forwarded or the route
       * refuses with LEAGUE_PREVIOUSLY_DELETED and the tick appears to do
       * nothing.
       */
      const confirmReimportOfDeleted = leagues.some(
        (l) => l.sourceId === sourceId && l.previouslyDeleted,
      )
      const res = await submitImportCreation(
        provider,
        sourceId,
        '',
        undefined,
        confirmReimportOfDeleted ? { confirmReimportOfDeleted: true } : undefined,
      ).catch(() => null)
      if (!res) {
        setBulkStatus(prev => ({ ...prev, [sourceId]: 'unconfirmed' }))
        setBulkMessage(prev => ({ ...prev, [sourceId]: unconfirmedImport(language) }))
        return { leagueId: sourceId, status: 'unconfirmed', reason: null }
      }
      /*
       * An unverified account is refused for EVERY row, so marking this one "failed" would be the
       * first of fifty identical failures. Leave the row untouched and let the caller stop the run
       * and show the verify step instead.
       */
      if (!res.ok && res.verificationRequired) {
        setBulkStatus((prev) => {
          const next = { ...prev }
          delete next[sourceId]
          return next
        })
        return { leagueId: sourceId, status: 'failed', reason: null, verificationRequired: true }
      }
      /*
       * Attestation is deliberately NOT auto-accepted here. The server asks for it
       * when someone imports a league they do not commission, and answering that on
       * their behalf across dozens of leagues would be attesting to something they
       * never read. Those are surfaced for a one-by-one decision instead.
       */
      /*
       * ⚠ `res.ok` ALONE CANNOT MEAN "IMPORTED". The commit route 200s for an
       * idempotent replay too — a league already imported short-circuits on the
       * import-run key and never reaches the 409 path, which only fires for a
       * league that has never completed a run. A production bulk run over 55
       * leagues reported "33 imported" while importing exactly none of them.
       */
      /*
       * ⚠ 404 vs 429/503, NOT ONE "FAILED" BUCKET. Keyed on `res.status` rather than
       * `res.code` because `res.status` is the one signal BOTH server-side failure
       * paths set correctly today — the commissioner gate and the normalization
       * pipeline (see mapGateFailureStatus in lib/league-import/commissionerGateResponse.ts
       * and mapImportCommitErrorStatus in app/api/leagues/import/commit/route.ts) — while `code` is only populated on
       * the gate path so far. A 404 means this league id does not exist and never
       * will; a 429/503 means the provider itself is unavailable right now and a
       * retry — especially after the backoff below — is expected to work.
       */
      const status: BulkStatus = res.ok
        ? res.existed
          ? 'exists'
          : 'done'
        : res.status === 409
          ? res.code === 'LEAGUE_ALREADY_IMPORTED' ? 'exists' : 'unconfirmed'
          : res.requiresAttestation
            ? 'needs-attestation'
            : res.status === 404
              ? 'not-found'
              : res.status === 429 || res.status === 503
                ? 'provider-unavailable'
                : 'failed'
      const message = res.ok ? null : res.error || null
      setBulkMessage((prev) => {
        // Cleared on success so a retry that works does not leave the previous
        // attempt's error sitting on a row that has since imported.
        if (!message) {
          if (!prev[sourceId]) return prev
          const next = { ...prev }
          delete next[sourceId]
          return next
        }
        return { ...prev, [sourceId]: message }
      })
      setBulkStatus((prev) => ({ ...prev, [sourceId]: status }))
      return { leagueId: sourceId, status, reason: message }
    },
    // `leagues` is read to decide whether this row needs the deleted-league
    // confirmation; omitting it would capture a stale list and silently drop
    // the flag for a league discovered after the callback was created.
    [provider, leagues, language]
  )

  const runBulkImport = useCallback(async () => {
    if (bulkRunning || selectedLeagues.length === 0) return
    setBulkRunning(true)
    setBulkDone(false)
    const resume = verifyGate?.k === 'bulk'
    if (!resume) {
      setBulkStatus({})
      setBulkMessage({})
    }
    setError(null)
    const startedAt = Date.now()
    const results: BulkLeagueResult[] = []
    for (let i = 0; i < selectedLeagues.length; i++) {
      const sourceId = selectedLeagues[i].sourceId
      if (resume && bulkStatus[sourceId] && bulkStatus[sourceId] !== 'importing') {
        results.push({ leagueId: sourceId, status: bulkStatus[sourceId], reason: bulkMessage[sourceId] || null })
        continue
      }
      const result = await importOneLeague(sourceId)
      if (result.verificationRequired) {
        // Not "done": nothing was attempted past the gate, and the summary would say otherwise.
        setVerifyGate({ k: 'bulk' })
        setBulkRunning(false)
        return results
      }
      setVerifyGate(null)
      results.push(result)
      const isLast = i === selectedLeagues.length - 1
      if (!isLast) {
        await delay(
          result.status === 'provider-unavailable' ? BULK_IMPORT_PROVIDER_BACKOFF_MS : BULK_IMPORT_PACING_MS
        )
      }
    }
    setBulkRunning(false)
    setBulkDone(true)

    const countOf = (status: BulkStatus) => results.filter((r) => r.status === status).length
    posthog.capture('league_bulk_import_completed', {
      platform: provider,
      league_count: results.length,
      done_count: countOf('done'),
      exists_count: countOf('exists'),
      needs_attestation_count: countOf('needs-attestation'),
      not_found_count: countOf('not-found'),
      provider_unavailable_count: countOf('provider-unavailable'),
      failed_count: countOf('failed'),
      unconfirmed_count: countOf('unconfirmed'),
      duration_ms: Date.now() - startedAt,
    })

    /*
     * One event for the whole run, counting only rows that actually wrote.
     * 'exists' is excluded for the same reason `skipped`/`existed` is on the
     * single-league path: it is an idempotent replay, not a connection. Read off
     * `results` rather than `bulkCounts`, because bulkCounts derives from
     * `bulkStatus` state that has not re-rendered yet at this point.
     */
    const connected = results.filter((r) => r.status === 'done')
    if (connected.length > 0) {
      trackLeagueConnected({
        platform: provider,
        sport: selectedLeagues.find((l) => l.sourceId === connected[0].leagueId)?.sport,
        leagueCount: connected.length,
      })
    }

    return results
  }, [bulkRunning, selectedLeagues, importOneLeague, provider, verifyGate, bulkStatus, bulkMessage])

  /**
   * Re-runs a single failed league in place. Deliberately NOT a navigation: a
   * failed row is usually a transient provider hiccup partway through a long run,
   * and routing it through the preview → commit panels to recover would cost the
   * list (and, before `backToList`, the other fifty-four rows) for what is one
   * button press. The row shows "Importing…" while it goes and settles on whatever
   * the retry actually returned — including `failed` again, with the new reason.
   */
  const retryLeague = useCallback(
    async (sourceId: string, queued = false) => {
      if (bulkRunning) return
      setError(null)
      if (!queued) setBulkRunning(true)
      try {
        const result = await importOneLeague(sourceId)
        if (result.verificationRequired) {
          setBulkStatus(prev => ({ ...prev, [sourceId]: bulkStatus[sourceId] }))
          setVerifyGate({ k: 'row', sourceId })
        } else {
          setVerifyGate(null)
        }
        return result
      } finally {
        if (!queued) setBulkRunning(false)
      }
    },
    [bulkRunning, importOneLeague, bulkStatus]
  )

  /*
   * "I've confirmed — continue": re-run exactly the step that was refused. Each runner clears the
   * gate on any other outcome and re-opens it if the account is still unverified, so the card stays
   * mounted (and keeps "sent to …") across a retry that came too early.
   */
  const resumeAfterVerify = useCallback(async () => {
    const gate = verifyGate
    if (!gate || verifyResuming) return
    setVerifyResuming(true)
    try {
      if (gate.k === 'discover') await runDiscover(gate.identifier)
      else if (gate.k === 'preview') await runPreview(gate.sourceId, gate.attest)
      else if (gate.k === 'commit') await runCommit(gate.sourceId, gate.attested, gate.force, gate.claimTeamId, gate.espnRunBy ?? null)
      else if (gate.k === 'bulk') await runBulkImport()
      else await retryLeague(gate.sourceId)
    } finally {
      setVerifyResuming(false)
    }
  }, [verifyGate, verifyResuming, runDiscover, runPreview, runCommit, runBulkImport, retryLeague])

  const bulkCounts = (() => {
    const v = Object.values(bulkStatus)
    const notFound = v.filter((s) => s === 'not-found').length
    const providerUnavailable = v.filter((s) => s === 'provider-unavailable').length
    const otherFailed = v.filter((s) => s === 'failed' || s === 'unconfirmed').length
    return {
      done: v.filter((s) => s === 'done').length,
      exists: v.filter((s) => s === 'exists').length,
      needsAttestation: v.filter((s) => s === 'needs-attestation').length,
      notFound,
      providerUnavailable,
      /*
       * Rolls up every terminal non-success, non-attestation outcome so the
       * existing summary strings ("X failed", "X did not import") keep meaning
       * what they said before 'not-found' and 'provider-unavailable' were split
       * out of the old single 'failed' bucket — see BULK_STATUS_LABEL's note.
       * The per-row badge still shows the specific one via `bulkStatus` directly.
       */
      failed: notFound + providerUnavailable + otherFailed,
      processed: v.filter((s) => s !== 'importing').length,
    }
  })()

  /*
   * ⚠ DESIGN-PREVIEW ESCAPE HATCH, NOT THE DEFAULT. `?state=` renders the static
   * connecting/result frames so the handoff can still be reviewed without running
   * a real import. Everything else on this screen is live.
   */
  const forcedState = state && state !== 'pick' ? state : null

  /*
   * ⚠ 6c IS A TAKEOVER, AND APPENDING IT WAS NOT ENOUGH. Rendered below the picker
   * and the discovered list, the progress ring landed roughly 1,400px down a page
   * the user was not scrolled to — so pressing Import appeared to do nothing, which
   * is the exact failure the screen exists to prevent. The handoff draws it as the
   * only thing on the frame.
   *
   * ⚠ BUT NOT DURING DISCOVERY. A lookup is not an import: it is fast, it is often
   * wrong (a typo'd username), and hiding the field someone needs to correct while
   * they wait is worse than a spinner. Discovery keeps the existing inline
   * `Working` line and leaves the form on screen; the takeover starts once a
   * specific league is being read or written.
   */
  const onPickScreen =
    !platformChosen && !matchedCount && leagues.length === 0 && phase.k === 'idle' && !verifyGate && !error

  const bulkAllIn =
    bulkDone &&
    !bulkRunning &&
    bulkCounts.needsAttestation + bulkCounts.failed === 0 &&
    bulkCounts.done + bulkCounts.exists > 0
  const lastSpace = copy.where.lastIndexOf(' ') + 1
  const es = isSpanish(language)
  function nextActions(id: string, sport?: string | null) {
    const prompt = importCopy(es).rosterPrompt
    const query = new URLSearchParams({ leagueId: id, prompt })
    if (sport) query.set('sport', sport)
    return <div className="af-next-actions">
      <Link href={'/chimmy/chat?' + query.toString()}>{importCopy(es).analyzeRoster}</Link>
      <Link href={'/core/rankings?scope=league&panel=power&league=' + encodeURIComponent(id)}>
        {importCopy(es).powerRankings}
      </Link>
    </div>
  }
  function manageImports() {
    setManaging(true)
    document.getElementById(tabsId + '-manage-tab')?.focus()
  }
  const showFilters = provider === 'sleeper' && leagues.length + matchedRows.length > 1
  const sizes = Array.from(new Set([...leagues, ...matchedRows].flatMap(row =>
    row.totalTeams ? [row.totalTeams] : []))).sort((a, b) => a - b)
  const matchesRow = (row: DiscoveredLeague, imported: boolean) =>
    (!showFilters || (includesRow(row, filters, imported) &&
      (!sizeFilter || String(row.totalTeams) === sizeFilter) &&
      (!selectedOnly || (!imported && !excluded[row.sourceId])))) &&
    matchesImportSearch(leagueSearch, [row.name, row.season, row.sport])
  const visibleRows = leagues.filter(row => matchesRow(row, false))
  const visibleImported = showFilters ? matchedRows.filter(row => matchesRow(row, true)) : []
  const hiddenSelected = selectedLeagues.length - visibleRows.filter(row => !excluded[row.sourceId]).length
  function showAllRows() {
    setFilters(clearFilters)
    setLeagueSearch('')
    setSizeFilter('')
    setSelectedOnly(false)
  }
  const liveBatch = bulkRunning && !bulkDone
  const resultsVisible = bulkDone && phase.k === 'idle' && !verifyGate
  const attempted = bulkDone ? leagues.filter(l => Object.prototype.hasOwnProperty.call(bulkStatus, l.sourceId)) : []
  const problems = attempted.filter(l => !['done', 'exists'].includes(bulkStatus[l.sourceId]))
  const ready = attempted.filter(l => ['done', 'exists'].includes(bulkStatus[l.sourceId]))
  const retryable = problems.filter(l => ['failed', 'provider-unavailable'].includes(bulkStatus[l.sourceId]))
  const resultTitle = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!resultsVisible || managing) return
    resultTitle.current?.focus({ preventScroll: true })
    resultTitle.current?.closest('.af-im-workspace')?.scrollIntoView?.({ block: 'start' })
  }, [resultsVisible, managing])

  async function retryFailed() {
    if (bulkRunning || verifyGate || !retryable.length) return
    setBulkRunning(true)
    try {
      for (const [index, league] of retryable.entries()) {
        const result = await retryLeague(league.sourceId, true)
        if (!result || result.verificationRequired) break
        if (index + 1 < retryable.length) {
          await delay(result.status === 'provider-unavailable' ? BULK_IMPORT_PROVIDER_BACKOFF_MS : BULK_IMPORT_PACING_MS)
        }
      }
    } finally {
      setBulkRunning(false)
    }
  }

  const allExisting = matchedCount > 0 && !leagues.length
  const formFolded = (leagues.length > 0 || allExisting) && !error && !verifyGate
  const reviewing = leagues.length > 0 || (phase.k !== 'idle' && phase.k !== 'discovering')
  const completed = phase.k === 'done' || bulkDone || (allExisting && !error && !verifyGate)
  const step = completed ? 5 : liveBatch || phase.k === 'committing' ? 4 : onPickScreen ? 1 : reviewing ? 3 : 2
  const journey = importCopy(es).journeySteps

  useEffect(() => {
    if ((bulkDone && !bulkRunning) || phase.k === 'done') void readHistory(true)
  }, [bulkDone, bulkRunning, phase.k, readHistory])

  // Only move focus on an explicit platform change, never during background discovery.
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    const target = onPickScreen ? platformButton.current : fieldHeading.current
    target?.focus()
  }, [onPickScreen, provider])

  function changePlatform() {
    moveFocus.current = true
    setAccount('')
    reset()
    setVerifyGate(null)
    setPlatformChosen(false)
  }

  const importTakeover =
    phase.k === 'previewing' ||
    phase.k === 'committing' ||
    /* 6d is the last screen of the flow. Leaving the picker above it means the
       success message lands below a form the user has already finished with. */
    phase.k === 'done' ||
    forcedState === 'connecting'

  /*
   * ── 6c: the checklist, derived from the phase machine ───────────────────────
   *
   * ⚠ THREE STEPS BECAUSE THERE ARE THREE CALLS. See the note at the top of
   * ImportProgress: the handoff draws four, but "matchups and scoring" and "past
   * seasons" both happen inside the single synchronous commit, so sequencing them
   * on screen would invent an order the backend never reports. Every state below
   * is read off `phase`, so the checklist cannot claim a step the screen is not on.
   */
  const progressSteps: ImportStep[] = (() => {
    const discovering = phase.k === 'discovering'
    const previewing = phase.k === 'previewing'
    const committing = phase.k === 'committing'
    const targetId = phase.k === 'previewing' || phase.k === 'committing' ? phase.sourceId : null
    const target = leagues.find(row => row.sourceId === targetId)
    const discoveryDone = !discovering && (leagues.length > 0 || previewing || committing)

    return [
      {
        key: 'discovery',
        title: target ? providerLabel : 'Discovery',
        detail: discovering
          ? `Asking ${providerLabel} what you play in`
          : target
            ? [target.name, target.season, target.totalTeams && copy.teamCount(target.totalTeams)].filter(Boolean).join(' · ')
            : canDiscover
              ? 'Looking up your account'
              : 'Reading the league ID you entered',
        state: discovering ? 'working' : discoveryDone ? 'done' : 'queued',
      },
      {
        key: 'preview',
        title: 'Teams and rosters',
        detail: previewing
          ? 'Reading the league and its teams'
          : committing || phase.k === 'done'
            ? 'Teams, managers and rosters read'
            : 'Reads the league before anything is written',
        state: previewing ? 'working' : committing || phase.k === 'done' ? 'done' : 'queued',
      },
      {
        key: 'commit',
        title: 'Matchups and scoring settings',
        detail: committing
          ? 'Writing your read-only copy'
          : phase.k === 'done'
            ? 'Scoring rules and the matchup schedule are in'
            : 'Scoring rules and the matchup schedule',
        state: committing ? 'working' : phase.k === 'done' ? 'done' : 'queued',
      },
      {
        /*
         * ⚠ THE FOURTH ROW IS REAL, BUT IT DOES NOT GET ITS OWN MOMENT. The handoff
         * draws matchups/scoring and past seasons finishing separately; both happen
         * inside the SAME synchronous commit call, which reports once. So this row
         * cannot go WORKING while the one above is still WORKING without inventing a
         * sequence — the two resolve together, which is why the ring steps 50 → 100
         * rather than passing through 75.
         *
         * What IS separately real is the OUTCOME: readBackfillOutcome gives a genuine
         * `seasonsImported`, and it is nullable by design because a resolved backfill
         * promise does not mean seasons were written. All three answers are
         * distinguishable here — a count, an honest "none found", and "we could not
         * tell" — which is more than the design asked for and less than it implied.
         */
        key: 'seasons',
        title: 'Past seasons',
        detail: committing
          ? 'Reading prior seasons'
          : phase.k === 'done'
            ? typeof phase.seasonsImported === 'number' && phase.seasonsImported > 0
              ? `${phase.seasonsImported} ${phase.seasonsImported === 1 ? 'season' : 'seasons'} imported · powers your career and legacy record`
              : phase.seasonsImported === 0
                ? 'No prior seasons found on this league'
                : 'Imported — the provider did not report how many seasons'
            : 'Powers your career and legacy record',
        state: committing ? 'working' : phase.k === 'done' ? 'done' : 'queued',
      },
    ]
  })()

  /*
   * ── 6d: the stat cards ──────────────────────────────────────────────────────
   *
   * ⚠ A CARD IS OMITTED RATHER THAN GUESSED. Handoff rule 4 wants exact counts from
   * this import; the corollary is that a number this screen cannot source must not
   * appear at all. `seasonsImported` is null whenever the provider's backfill answer
   * was unreadable, and a null is dropped here rather than rendered as 0 — a "0
   * seasons of history" card reports a finding we did not make.
   */
  const doneStats: ImportDoneStat[] = (() => {
    if (phase.k !== 'done') return []
    const out: ImportDoneStat[] = []

    /* Leagues written in THIS run: the bulk tally when a bulk run happened, else 1. */
    const importedCount = bulkDone ? bulkCounts.done : phase.skipped ? 0 : 1
    out.push({
      key: 'leagues',
      value: importedCount,
      label: importedCount === 1 ? 'league imported' : 'leagues imported',
    })

    /*
     * Teams, not "players on your rosters". The commit returns no player count, and
     * the preview's per-manager `players[]` covers every manager in the league — the
     * handoff's figure would need the viewer's own roster, which is not in either
     * payload. This is the adjacent fact we can actually stand behind.
     */
    const teams = leagues.find((l) => l.sourceId === phase.sourceId)?.totalTeams
    if (typeof teams === 'number' && teams > 0) {
      out.push({ key: 'teams', value: teams, label: teams === 1 ? 'team in your league' : 'teams in your league' })
    }

    if (typeof phase.seasonsImported === 'number' && phase.seasonsImported > 0) {
      out.push({
        key: 'seasons',
        value: phase.seasonsImported,
        label: phase.seasonsImported === 1 ? 'season of history' : 'seasons of history',
      })
    }

    /*
     * ⚠ THE "NEEDS YOU" CARD IS ONLY --bad ABOVE ZERO (handoff rule 1), and at zero
     * it becomes a --good "all set" rather than a red 0. What counts as needing you
     * is this run's own unfinished business: leagues the commissioner gate asked you
     * to confirm, plus outright failures. Both are real outcomes of this import and
     * both have an action on this screen.
     */
    const needsYou = bulkDone ? bulkCounts.needsAttestation + bulkCounts.failed : 0
    out.push(
      needsYou > 0
        ? { key: 'needs', value: needsYou, label: needsYou === 1 ? 'thing needs you' : 'things need you', tone: 'bad' }
        : { key: 'needs', value: 0, label: 'left for you to do', tone: 'good' },
    )
    return out
  })()

  /*
   * ── 6d: "Open in {Platform}" ────────────────────────────────────────────────
   *
   * ⚠ RESOLVED, NEVER CONSTRUCTED. `resolveSourceLink` is the one gate for provider
   * URLs in this repo — every href it returns has passed that provider's EXACT-host
   * HTTPS allowlist, and it falls back to the provider homepage rather than guessing
   * a deep link it cannot verify. Building `https://sleeper.com/leagues/${id}` here
   * by hand would sidestep all of that for one button.
   *
   * Null is a real answer: an unknown platform or an unresolvable id yields no link
   * and the button simply does not render.
   */
  const doneSourceLink = (() => {
    if (phase.k !== 'done') return null
    const link = resolveSourceLink({
      platform: provider,
      sourceLeagueId: phase.sourceId,
      leagueName: phase.leagueName,
      // A pasted link was never in the discovered list, but its key says the sport: `nba.l.123`.
      sport: phase.sport ?? phase.sourceId.split('.l.')[0],
      action: 'league',
    })
    return link ? { href: link.href, label: `Open in ${link.providerLabel}` } : null
  })()

  /*
   * ── 6d: the Chimmy aside ────────────────────────────────────────────────────
   *
   * ⚠ DERIVED FROM THIS RUN, NOT WRITTEN IN ADVANCE. The handoff's line is an
   * analytical claim about players across rosters; nothing here can compute that.
   * What this screen genuinely knows the moment it renders is what the backfill
   * reported, so that is what Chimmy says — and when the backfill reported nothing
   * knowable, it falls back to the one thing that is always true on this screen.
   */
  const doneChimmyNote = (() => {
    if (phase.k !== 'done') return null
    const seasons = phase.seasonsImported
    if (typeof seasons === 'number' && seasons > 0) {
      return (
        <>
          I pulled {seasons} {seasons === 1 ? 'past season' : 'past seasons'} in alongside this
          one &mdash; that history is what your career and legacy records are built from.
        </>
      )
    }
    return (
      <>
        Nothing on {providerLabel} changed. From here I only ever read this league &mdash; every
        number you see is built from that read-only copy.
      </>
    )
  })()

  /*
   * 6d's outstanding-issue row. Bound to the same bulk outcomes as the card above,
   * so the two can never disagree, and rendered only when there is genuinely
   * something to act on. Its action returns to the discovered list, which is where
   * the per-league confirm panels live.
   */
  const doneIssue =
    phase.k === 'done' && bulkDone && bulkCounts.needsAttestation + bulkCounts.failed > 0
      ? {
          title:
            bulkCounts.needsAttestation > 0
              ? `${bulkCounts.needsAttestation} ${bulkCounts.needsAttestation === 1 ? 'league needs' : 'leagues need'} your confirmation`
              : `${bulkCounts.failed} ${bulkCounts.failed === 1 ? 'league' : 'leagues'} did not import`,
          meta:
            bulkCounts.needsAttestation > 0
              ? `${providerLabel} · confirm you are authorised to import them`
              : `${providerLabel} · open each one to see why`,
          actionLabel: 'Review them',
          onAction: backToList,
        }
      : null

  // The Enter handlers check this too: with only the button disabled, Enter started overlapping lookups.
  const lookupBusy = phase.k === 'discovering' || phase.k === 'previewing'

  /*
   * The connect action, hoisted so it can sit ON the field's row for every
   * provider that has a field, and stand alone for Yahoo, which does not. Same
   * button, same handler, same disabled rule — declared once so the two
   * placements cannot drift apart.
   */
  const seasonPicker = provider === 'sleeper' ? (
    <label className="af-season-picker">
      {importCopy(es).findSeason}
      <select value={searchSeason} disabled={lookupBusy} onChange={e => { discoverSeq.current++; setSearchSeason(e.target.value) }}>
        <option value="">{importCopy(es).currentSeason}</option>
        {Array.from({ length: 12 }, (_, i) => new Date().getFullYear() - i - 1).map(year =>
          <option key={year} value={year}>{year}</option>)}
      </select>
    </label>
  ) : null
  const submitButton = (
    <button
      type="button"
      className="af-btn af-im-submit"
      data-testid="import-discovery-find"
      disabled={lookupBusy}
      onClick={() => {
        const typed = account.trim()
        /*
          ⚠ A TYPED YAHOO LEAGUE ID MUST BYPASS DISCOVERY, NOT FEED IT.
          Yahoo supports discovery, so `canDiscover` is true and this used
          to run the account-wide lookup unconditionally — which would
          ignore what was typed and fail in exactly the way the person was
          typing to get around.
        */
        if (usesConnectedAccount && typed) {
          void runPreview(toYahooLeagueKey(typed))
          return
        }
        if (canDiscover) void runDiscover(typed)
        else if (typed) void runPreview(typed)
        else setError(EMPTY_LEAGUE_ID_ERROR)
      }}
    >
      {/*
        "Find my leagues" only makes sense when there is something to
        search from. Yahoo supports discovery but normally takes no
        identifier, so the same label there would promise a search of
        something never entered — unless a league ID has been typed, in
        which case that is precisely what the button will do.
      */}
      {usesConnectedAccount
        ? account.trim()
          ? copy.importLeague
          : copy.connectYahoo
        : canDiscover
          ? copy.findLeagues
          : copy.checkLeague}
      <span className="af-im-submit-arrow" aria-hidden>
        &rarr;
      </span>
    </button>
  )

  function restoreResults(job: StoredBatch): void {
    discoverSeq.current++
    hasPrefill.current = true
    setManaging(false)
    setPlatformChosen(true)
    setProvider(job.provider)
    setPhase({ k: 'idle' })
    setError(null)
    setVerifyGate(null)
    setMatchedCount(0)
    setMatchedRows([])
    setLeagues(job.items)
    setExcluded({})
    setBulkMessage(Object.fromEntries(job.items.map((item, i) => [item.sourceId,
      job.outcomes[i] === 'unconfirmed'
        ? (importCopy(es).checkOutcome)
        : ''])))
    setBulkStatus(Object.fromEntries(job.items.map((item, i) => [item.sourceId, job.outcomes[i]])))
    setBulkDone(true)
    setBulkRunning(false)
    background.dismiss(job)
  }
  const background = useBackgroundBatch(restoreResults)
  const queued = background.job
  const canQueue = background.ready && (provider === 'sleeper' || provider === 'fantrax') &&
    selectedLeagues.length <= 250 && selectedLeagues.every(l => /^[a-zA-Z0-9_-]{1,100}$/.test(l.sourceId))
  if (background.loginHref || background.sending || background.uncertain || (queued && !queued.finished)) {
    const progress: Record<string, BulkStatus> = {}
    queued?.outcomes.forEach((value, i) => { progress[queued.items[i].sourceId] = value })
    if (queued?.active && queued.items[queued.outcomes.length]) progress[queued.items[queued.outcomes.length].sourceId] = 'importing'
    return (
      <div className="af-core af-im af-im--simple af-im-workspace">
        <div className="af-im-topbar">
          <Link href="/core" className="af-im-brand"><Shield /><span className="af-im-wordmark">AllFantasy</span></Link>
          <Link href="/core" className="af-im-skip">{importCopy(es).dashboard} <ArrowRight size={16} aria-hidden /></Link>
        </div>
        <div className="af-im af-im--simple af-im-flow">
          <StepBar current={4} names={journey} label={copy.journey} done={copy.done} />
          {background.loginHref && <div role="alert" className="af-receipt">
            <p>{importCopy(es).sessionExpired}</p>
            <Link href={background.loginHref}>{importCopy(es).signIn}</Link>
          </div>}
          {background.offline && <div role="alert" className="af-receipt">
            <p>{background.missing ? (importCopy(es).missingImport)
              : (importCopy(es).reconnecting)}</p>
            <button type="button" onClick={background.refresh}>{copy.retryHistory}</button>
            {background.missing && <Link href="/import">{copy.change}</Link>}
          </div>}
          {queued && !queued.finished ? (
            <BulkImportProgress provider={queued.provider} leagues={queued.items} status={progress} platform={queued.provider === 'sleeper' ? 'Sleeper' : 'Fantrax'}
              spanish={es} background backingOff={queued.backingOff} />
          ) : !background.loginHref && !background.offline && <p role="status">{importCopy(es).saving}</p>}
        </div>
      </div>
    )
  }


  return (
    /*
     * `data-phase` lets the stylesheet put the moment in focus: while a preview or a confirmation
     * is open, the connect form steps aside so the card sits directly under the league list.
     * CSS only — the form stays mounted, so nothing it holds (a typed id, the ESPN panel's
     * state) is lost when the person presses Back.
     */
    <div className="af-core af-im af-im--simple af-im-workspace">
      <div className="af-im-topbar">
        {liveBatch ? <div className="af-im-brand"><Shield /><span className="af-im-wordmark">AllFantasy</span></div> :
        <Link href="/" className="af-im-brand" aria-label="AllFantasy — home">
          <Shield />
          <span className="af-im-wordmark">AllFantasy</span>
        </Link>}
        <ImportTabs id={tabsId} spanish={es} managing={managing} change={setManaging}
          count={liveBatch ? undefined : history?.length} busy={bulkRunning || fxSaving || phase.k === 'committing'} />
        {!liveBatch && <Link href="/core" className="af-im-skip">
          {managing || bulkDone || phase.k === 'done' ? (importCopy(es).dashboard) : copy.skip} <ArrowRight size={16} aria-hidden />
        </Link>}
      </div>

      <section role="tabpanel" id={tabsId + '-manage'} aria-labelledby={tabsId + '-manage-tab'}
        hidden={!managing} className="af-im-library">
        <ManageImports active={managing} connectionChanged={setConnection} spanish={es} leagues={history}
          refresh={refreshManagement} refreshing={refreshing} canSync={canSync} goImport={() => setManaging(false)} />
      </section>
      <section role="tabpanel" id={tabsId + '-add'} aria-labelledby={tabsId + '-add-tab'} hidden={managing}
        className="af-im af-im--simple af-im-flow" data-platform-choice={provider} data-phase={phase.k} data-screen={onPickScreen ? 'pick' : 'field'}>
      {queued?.finished && onPickScreen && (
        <div className="af-receipt af-receipt-box af-previous">
          <div><strong>{importCopy(es).finished}</strong>
            <p>{queued.outcomes.filter(s => s === 'done' || s === 'exists').length} {importCopy(es).of} {queued.items.length} {importCopy(es).inApp}</p>
          </div>
          <button type="button" onClick={() => restoreResults(queued)}>{importCopy(es).viewResults}</button>
        </div>
      )}
      {background.offline && !queued && <p role="alert">{importCopy(es).backgroundUnavailable}</p>}
      <StepBar current={step} names={journey} label={copy.journey} done={copy.done} />
      {onPickScreen ? (
        <header className="af-im-head af-im-ask">
          <div className="af-im-intro">
            <span className="af-im-kicker">{copy.journey}</span>
            <h1 className="af-im-title" aria-label={copy.where}>{copy.where.slice(0, lastSpace)}<span className="af-flourish">{copy.where.slice(lastSpace)}</span></h1>
            <p className="af-im-sub">{copy.intro}</p>
          </div>
          <div className="af-im-network" aria-hidden><Image unoptimized width={110} height={110} src="/brand/af-shield-transparent.png" alt="" /></div>
        </header>
      ) : null}

      {/*
        The outcome of a Yahoo round-trip. Both of these were previously written to
        the query string and read by nothing, so a failed connect looked identical
        to never having tried.
      */}
      {onPickScreen || (provider !== 'yahoo' && !yahooError) ? null : yahooError === 'coming_soon' ? (
        /* Not an error: the entry point refused because Yahoo is not live. No retry link — it
           would only send them round the same refusal. */
        <div className="af-im-note" role="status">
          <p>{importComingSoonMessage('yahoo')}</p>
        </div>
      ) : yahooError ? (
        <div className="af-im-error" role="alert">
          <p className="af-im-error-text">{describeYahooError(yahooError, yahooErrorDesc)}</p>
          <a className="af-im-error-link" href={YAHOO_CONNECT_HREF}>
            Try connecting Yahoo again →
          </a>
        </div>
      ) : yahooConnected && !allExisting ? (
        <div className="af-im-note" role="status">
          {/*
            ⚠ THIS SAID "YOUR LEAGUES ARE LISTED BELOW" WHETHER OR NOT ANY WERE.
            An empty list is a real outcome of a successful connect, and pairing it
            with a sentence asserting the opposite is how a working connection reads
            as a broken screen: the banner promised leagues, none appeared, and the
            button beneath it looked dead. All three states are now distinguishable.
          */}
          {leagues.length > 0 ? (
            <p>Yahoo is connected. Your Yahoo leagues are listed below.</p>
          ) : phase.k === 'discovering' ? (
            <p>Yahoo is connected. Looking up your leagues&hellip;</p>
          ) : (
            <p>
              Yahoo is connected, but no leagues have come back yet. Choose Yahoo below
              and press Connect Yahoo to look again.
            </p>
          )}
        </div>
      ) : null}

      {history === null && !importTakeover && !onPickScreen && !bulkAllIn && (
        <p className="af-im-note" role="status">{copy.historyError}</p>
      )}
      {formFolded && !importTakeover && !liveBatch && !bulkDone && phase.k === 'idle' && (
        <div className="af-im-review-nav">
          <button type="button" className="af-im-back" data-testid="import-back-to-platforms"
            onClick={changePlatform} disabled={bulkRunning}>
            <ArrowLeft size={16} aria-hidden /> {copy.change}
          </button>
          {provider !== 'sleeper' && <strong><PlatformMark provider={provider} />{providerPillLabel(providerLabel)}</strong>}
        </div>
      )}
      {provider === 'sleeper' && formFolded && phase.k === 'idle' && !liveBatch && !bulkDone && (
        <div className="af-account-bar">
          <PlatformMark provider="sleeper" className="af-im-mark" />
          <div><small>{importCopy(es).sourceLabel}</small><strong>{accountLabel || account || 'Sleeper'} · {searchSeason || leagues[0]?.season || matchedRows[0]?.season || importCopy(es).currentSeason}</strong></div>
          <button type="button" className="af-im-select-btn" onClick={() => {
            const season = searchSeason
            reset()
            setSearchSeason(season)
            requestAnimationFrame(() => fieldHeading.current?.focus())
          }}>{importCopy(es).editLookup}</button>
        </div>
      )}
      {allExisting && formFolded && phase.k === 'idle' && (
        <section className="af-im-card af-im-card--leagues" data-testid="import-all-existing">
          <h2 className="af-im-found-title" tabIndex={-1} ref={reviewRef}>{copy.upToDate}</h2>
          <Link href="/core/leagues" className="af-btn af-im-alldone-go">{copy.openLeagues}</Link>
        </section>
      )}
      {liveBatch && <BulkImportProgress provider={provider} leagues={selectedLeagues} status={bulkStatus}
        platform={providerLabel} spanish={es} />}
      {resultsVisible && !importTakeover ? (
        <section className="af-receipt" data-testid="import-results">
          <header aria-live="polite" data-complete={bulkAllIn} data-testid={bulkAllIn ? 'import-bulk-all-in' : undefined}>
            <span className="af-im-kicker"><PlatformMark provider={provider} />{providerLabel} · {importCopy(es).results}</span>
            <h2 tabIndex={-1} ref={resultTitle}>
              {bulkAllIn && <Check className="af-result-check" aria-hidden />}
              {bulkRunning ? (importCopy(es).retrying)
                : bulkAllIn ? (importCopy(es).complete)
                : importCopy(es).review}
            </h2>
            <p>{resultCount(es, ready.length, attempted.length)}</p>
            <div className="af-receipt-track" aria-hidden="true">
              <span style={{ width: (100 * ready.length / Math.max(1, attempted.length)) + '%' }} />
            </div>
          </header>
          {problems.length > 0 && (
            <div className="af-receipt-box">
              <div className="af-receipt-head">
                <h3>{importCopy(es).attention} · {problems.length}</h3>
                {retryable.length > 1 && <button type="button" disabled={bulkRunning} onClick={() => void retryFailed()}>
                  {importCopy(es).retryFailed} ({retryable.length})
                </button>}
              </div>
              {problems.map(({ sourceId, name }) => {
                const status = bulkStatus[sourceId]
                const confirm = status === 'needs-attestation'
                const missing = status === 'not-found'
                const busy = status === 'importing'
                return (
                  <div className="af-receipt-row" key={sourceId}>
                    <div><strong>{name}</strong>
                      <small>{busy ? (importCopy(es).retrying)
                        : confirm ? (importCopy(es).permission)
                        : missing ? <><span>{importCopy(es).missing}</span>{' '}<span>{bulkMessage[sourceId] || (importCopy(es).checkId)}</span></>
                        : status === 'provider-unavailable' ? <><span>{importCopy(es).unavailable}</span>{' '}<span>{bulkMessage[sourceId] || (importCopy(es).tryLater)}</span></>
                        : bulkMessage[sourceId] || (importCopy(es).failed)}</small>
                    </div>
                    {!missing && !busy && <button type="button" disabled={bulkRunning}
                      onClick={() => confirm
                        ? setPhase({ k: 'attest', sourceId, message: bulkMessage[sourceId] || (importCopy(es).confirmPermission) })
                        : void retryLeague(sourceId)}>
                      {confirm ? (importCopy(es).confirm) : (importCopy(es).retry)}
                    </button>}
                  </div>
                )
              })}
            </div>
          )}
          {ready.length > 0 && (
            <details className="af-receipt-box" open={ready.length <= 6 && !problems.length}>
              <summary>{bulkCounts.done} {importCopy(es).importedCount}{bulkCounts.exists > 0 && ' · ' + bulkCounts.exists + (importCopy(es).existingCount)}</summary>
              {ready.map(l => {
                const linked = history?.find(r => r.platform === provider && r.sourceId === l.sourceId &&
                  l.season && String(r.season) === String(l.season))
                return <div className="af-receipt-row" key={l.sourceId}>
                  <div>{linked ? <>
                    <Link href={'/core?league=' + encodeURIComponent(linked.id)}>{l.name} →</Link>
                    {nextActions(linked.id, l.sport)}
                  </> : <strong>{l.name}</strong>}</div>
                  <span>{bulkStatus[l.sourceId] === 'exists' ? (importCopy(es).existing) : (importCopy(es).imported)}</span>
                </div>
              })}
            </details>
          )}
          <div className="af-receipt-actions">
            <button type="button" disabled={bulkRunning} onClick={manageImports}>{importCopy(es).manageSync}</button>
            {ready.length > 0 && !bulkRunning && <Link href={returnTo || '/core/leagues'} className="af-btn af-im-alldone-go">
              {returnTo ? (importCopy(es).continue) : copy.openLeagues}
            </Link>}
            <button type="button" disabled={bulkRunning} onClick={changePlatform}>{importCopy(es).importMore}</button>
          </div>
        </section>
      ) : null}


      {leagues.length > 0 && phase.k !== 'preview' && phase.k !== 'done' && !importTakeover && !liveBatch && !bulkDone ? (
        <section
          className="af-im-card af-im-card--leagues"
          data-many={leagues.length > 4 ? 'true' : undefined}
          data-testid="import-pending"
        >
          <header className="af-im-result-head">
            <div>
              <h2 className="af-im-found-title" ref={reviewRef} tabIndex={-1}>
                {rowsAreTeams
                  ? accountLabel
                    ? `Which team is yours in ${accountLabel}?`
                    : 'Which team is yours?'
                  : provider === 'sleeper' ? importHeadline(importCopy(es).reviewHeading)
                  : matchedCount ? copy.onlyNew(leagues.length) : copy.found(leagues.length)}
              </h2>
              {provider === 'sleeper' && <p className="af-im-found-sub">{copy.found(leagues.length)}. {leagues.length > 1 ? importCopy(es).reviewHint : importCopy(es).singleHint}</p>}
              {matchedCount ? (
                <p className="af-im-found-sub">{copy.accounted(matchedCount)}</p>
              ) : leagues.length > 1 && !rowsAreTeams && provider !== 'sleeper' ? (
                <p className="af-im-found-sub">{copy.selection}</p>
              ) : null}
            </div>
            {/*
              Select all skips previously deleted leagues. Only an explicit check can restore one.
            */}
            {leagues.length > 1 && !rowsAreTeams ? (
              <span className="af-im-select-tools">
                <button
                  type="button"
                  className="af-im-select-btn"
                  disabled={bulkRunning}
                  onClick={() => {
                    setExcluded(defaultExclusionsFor(leagues))
                    showAllRows()
                  }}
                >
                  {provider === 'sleeper' ? (importCopy(es).selectNew) : copy.selectAll}
                </button>
                <button
                  type="button"
                  className="af-im-select-btn"
                  disabled={bulkRunning}
                  onClick={() => {
                    const next: Record<string, true> = {}
                    for (const l of leagues) next[l.sourceId] = true
                    setExcluded(next)
                    setSelectedOnly(false)
                  }}
                >
                  {copy.clear}
                </button>
              </span>
            ) : null}
          </header>

          {handleLinkedElsewhere ? (
            <p className="af-im-field-help" role="status" data-testid="import-sleeper-linked-elsewhere">
              This Sleeper account is already linked to a different AllFantasy login. Sign in with that
              account to import these leagues.
            </p>
          ) : null}

          {showFilters || leagues.length >= IMPORT_SEARCH_MIN_ROWS ? (
            <div className="af-im-field af-im-list-search">
              <input
                type="search"
                inputMode="search"
                enterKeyHint="search"
                value={leagueSearch}
                onChange={(e) => setLeagueSearch(e.target.value)}
                placeholder={rowsAreTeams ? 'Search by team name' : provider === 'sleeper' ? importCopy(es).findByName : copy.searchLeagues}
                aria-label={rowsAreTeams ? 'Search teams' : 'Search leagues'}
                data-testid="import-league-search"
              />
            </div>
          ) : null}
          {showFilters && (
            <div className="af-filter-tools">
              <LeagueFilters rows={[...leagues, ...matchedRows]} filters={filters} change={setFilters} es={es} />
              <select aria-label={importCopy(es).teamSize} value={sizeFilter} onChange={e => setSizeFilter(e.target.value)}>
                <option value="">{importCopy(es).anySize}</option>
                {sizes.map(n => <option key={n} value={n}>{copy.teamCount(n)}</option>)}
              </select>
              {leagues.length > 1 && <button type="button" aria-pressed={selectedOnly}
                onClick={() => setSelectedOnly(!selectedOnly)}>
                {selectedOnly ? importCopy(es).allRows : importCopy(es).selectedOnly} · {selectedLeagues.length}
              </button>}
              {visibleRows.length + visibleImported.length > 0 &&
                (filters.kind || filters.status || filters.season || sizeFilter || leagueSearch || selectedOnly) &&
                <button type="button" onClick={showAllRows}>{importCopy(es).showAllLeagues}</button>}
            </div>
          )}
          {visibleRows.length + visibleImported.length === 0 ? (
            <p className="af-im-field-help" role="status" data-testid="import-league-search-empty">
              {importCopy(es).noResults}{' '}
              <button type="button" onClick={showAllRows}>{importCopy(es).showAllLeagues}</button>
            </p>
          ) : null}
          <ul className="af-im-league-list">
            {visibleImported.map(l => (
              <li key={l.sourceId} className="af-im-league">
                <span className="af-im-league-main">{l.name} · {l.season}</span>
                <button type="button" className="af-im-select-btn" onClick={manageImports}>
                  {importCopy(es).alreadyImported} →
                </button>
              </li>
            ))}
            {visibleRows.map((l) => {
              const choiceId = (leagues.length > 1 || l.previouslyDeleted) && !rowsAreTeams
                ? `${choicePrefix}-${encodeURIComponent(l.sourceId)}`
                : undefined
              /*
               * ⚠ THE PER-ROW "Reading…" STATE IS GONE, AND THAT IS THE TAKEOVER'S
               * DOING. It marked the one row being previewed or committed while the
               * list stayed on screen. 6c replaced that: those two phases now unmount
               * the whole list and show the progress screen instead, so this could
               * only ever have been false — TypeScript said so (TS2367, and
               * `phase.sourceId` on type `never`), and the compiler was right.
               */
              return (
                <li
                  key={l.sourceId}
                  className="af-im-league"
                  data-picked={
                    !excluded[l.sourceId] && leagues.length > 1 && !rowsAreTeams ? 'true' : undefined
                  }
                >
                  {/*
                    Only offered when there is more than one league — a lone
                    result has nothing to choose between, and a checkbox there
                    would imply the single "Import" button below it might not
                    apply to it.

                    ⚠ EXCEPT FOR A PREVIOUSLY-DELETED LEAGUE, WHICH ALWAYS GETS
                    ONE. Such a row starts unticked, and the tick IS the
                    confirmation — so suppressing the checkbox on a lone result
                    would leave it excluded with no control to include it, i.e.
                    a league the user could see and could not import.
                  */}
                  {choiceId ? (
                    <input
                      id={choiceId}
                      type="checkbox"
                      className="af-im-league-check"
                      checked={!excluded[l.sourceId]}
                      disabled={bulkRunning || Boolean(bulkStatus[l.sourceId])}
                      onChange={() => toggleLeague(l.sourceId)}
                      aria-label={`Include ${l.name} in the import`}
                    />
                  ) : null}
                  <label className="af-im-league-main" htmlFor={choiceId}>
                    <span className="af-im-league-name">
                      {provider === 'sleeper' && l.avatarUrl && /^https:\/\/sleepercdn\.com\/avatars\/thumbs\/[\w-]+$/.test(l.avatarUrl) &&
                        <Image alt="" unoptimized width={28} height={28} className="af-league-avatar" src={l.avatarUrl} />}
                      {l.name}
                    </span>
                    <span className="af-im-league-meta af-num">
                      {[l.season, l.sport?.toUpperCase(), l.totalTeams ? copy.teamCount(l.totalTeams) : null,
                        l.leagueType, l.receptionPoints == null ? null : l.receptionPoints === 0 ? 'Non-PPR' : l.receptionPoints + ' PPR']
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {/*
                      An unticked row has to say WHY it is unticked, or it reads
                      as a bug — the user sees a league they recognise, sitting
                      there excluded, with no explanation. This is also the
                      confirmation prompt itself: the sentence states what
                      ticking the box will do.
                    */}
                    {l.previouslyDeleted ? (
                      <span className="af-im-league-removed">
                        {copy.removed}
                      </span>
                    ) : null}
                    {/*
                      ⚠ WHY IT FAILED, NOT JUST THAT IT DID. "Failed" on its own makes
                      Retry a coin flip — a league that failed because it does not exist
                      will fail identically however many times it is pressed, and the
                      user has no way to tell that from a timeout worth re-running.
                      Only rendered for `failed`: the `needs-attestation` reason is the
                      attestation panel's job and would be duplicated here.
                    */}
                    {(bulkStatus[l.sourceId] === 'failed' ||
                      bulkStatus[l.sourceId] === 'not-found' ||
                      bulkStatus[l.sourceId] === 'provider-unavailable') &&
                    bulkMessage[l.sourceId] ? (
                      <span className="af-im-league-reason">{bulkMessage[l.sourceId]}</span>
                    ) : null}
                  </label>
                  {bulkStatus[l.sourceId] ? (
                    <span className="af-im-league-outcome">
                      <span
                        className={`af-im-league-status af-im-league-status--${bulkStatus[l.sourceId]}`}
                        role="status"
                      >
                        {BULK_STATUS_LABEL[bulkStatus[l.sourceId]]}
                      </span>
                      {/*
                        ⚠ THE BADGE ALONE WAS A DEAD END. Any bulk status replaced the
                        row's "Import" button outright, so the one status that asks the
                        user to DO something -- "Needs your confirmation" -- left them
                        nothing to click. The summary line says "do those individually",
                        and the only way to obey it was to reload /import and re-run
                        discovery. Observed on a real 55-league Sleeper run.

                        Goes straight to the attestation panel rather than re-previewing:
                        the commit already told us this exact league needs one, so routing
                        back through preview -> commit -> 403 -> attest would just make the
                        user re-earn a refusal we have already recorded.
                      */}
                      {bulkStatus[l.sourceId] === 'needs-attestation' ? (
                        <button
                          type="button"
                          className="af-btn af-btn--ghost af-im-league-btn"
                          disabled={bulkRunning}
                          onClick={() =>
                            setPhase({
                              k: 'attest',
                              sourceId: l.sourceId,
                              message:
                                bulkMessage[l.sourceId] ||
                                'Confirm you are authorized to import this league.',
                            })
                          }
                        >
                          Confirm
                        </button>
                      ) : null}
                      {/*
                        A failed row was as much a dead end as an unconfirmed one: the
                        badge replaced the button, so the only way to re-attempt a league
                        that hit a transient provider error midway through a long run was
                        to reload and re-discover. Retries in place instead.
                      */}
                      {bulkStatus[l.sourceId] === 'failed' ||
                      bulkStatus[l.sourceId] === 'not-found' ||
                      bulkStatus[l.sourceId] === 'provider-unavailable' ? (
                        <button
                          type="button"
                          className="af-btn af-btn--ghost af-im-league-btn"
                          disabled={bulkRunning}
                          onClick={() => void retryLeague(l.sourceId)}
                        >
                          Retry
                        </button>
                      ) : null}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="af-btn af-btn--ghost af-im-league-btn"
                      disabled={bulkRunning}
                      /*
                       * A TEST HOOK, AND IT IS LOAD-BEARING. `import-league-select-<sourceId>`
                       * is the contract `e2e/import-sleeper-canonical.spec.ts` drives the
                       * canonical import with; it came from `LeagueImportFlow`, which used to
                       * own `/import`, and moving the route to this screen left it behind. The
                       * spec has been dying on this exact click on every core run since — it
                       * said so in its own comment and left the call to a human. Keep it.
                       */
                      data-testid={`import-league-select-${l.sourceId}`}
                      onClick={() => void runPreview(l.sourceId)}
                    >
                      {rowsAreTeams ? 'This is my team' : provider === 'sleeper' || leagues.length > 1 ? copy.single : 'Import'}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>

          {/*
            Import all. Only worth offering when there is more than one, and hidden
            once a single import has taken over the screen.
          */}
          {leagues.length > 1 && !rowsAreTeams ? (
            <div className="af-im-bulk" role="region" aria-label="Import selected leagues">
              <span className="af-im-bulk-count af-num" aria-live="polite">
                {copy.selected(selectedLeagues.length, leagues.length)}
                {hiddenSelected > 0 && <button type="button" className="af-im-select-btn" onClick={showAllRows}>
                  {hiddenSelected} {importCopy(es).hiddenSelection}
                </button>}
              </span>
              {/*
                ⚠ THE LABEL COUNTS WHAT IS TICKED, NOT WHAT WAS FOUND (4d build
                rule 3). A button reading "Import 4 leagues" beside three ticked
                boxes is the kind of small lie that costs trust at the last step
                of a funnel — and this IS the last step.

                While running, the count names the league IN PROGRESS, not the
                ones finished. The loop is sequential and one commit can take a
                minute, so a finished count sits on "1 of 5" while league 2 works
                and reads as frozen.
              */}
              <button
                type="button"
                className="af-btn af-im-bulk-btn"
                disabled={bulkRunning || selectedLeagues.length === 0 || hiddenSelected > 0}
                onClick={() => {
                  if (provider === 'sleeper' && selectedLeagues.length === 1) void runPreview(selectedLeagues[0].sourceId)
                  else if (canQueue) void background.start(provider, selectedLeagues)
                  else void runBulkImport()
                }}
              >
                {bulkRunning
                  ? copy.importingLeague(Math.min(bulkCounts.processed + 1, selectedLeagues.length), selectedLeagues.length)
                  : selectedLeagues.length === 0
                    ? copy.pickLeague
                    : provider === 'sleeper' && selectedLeagues.length === 1 ? importCopy(es).reviewSelected
                    : copy.importSelected(selectedLeagues.length)}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* ── Step 1: provider picker ─────────────────────────────────── */}
      {importTakeover || bulkAllIn || formFolded ? null : (
      <section className="af-im-card af-im-card--connect">
        {onPickScreen ? (
          <>
            <ImportOverview rows={history} auth={connection} pausedKnown={pausedKnown} es={es}
              manage={manageImports} retry={() => void readHistory(true)} />
            <p className="af-import-scope">{importCopy(es).importScope}</p>
            <div className="af-im-providers af-im-pick" role="group" aria-label={copy.platform}>
              {platforms.map((opt, index) => {
                const enabled = canPick(opt)
                const open = isOpen(opt.provider)
                const hint = open
                  ? hints[opt.provider] ?? copy.leagueLink
                  : enabled ? copy.copyPaste : copy.comingSoon
                return (
                  <div className="af-platform-option" key={opt.provider} data-hide-in-ios-app={open ? undefined : ''}>
                  {!enabled && (index === 0 || canPick(platforms[index - 1])) && (
                    <h2 className="af-upcoming">{copy.comingSoon}</h2>
                  )}
                  <button
                    type="button"
                    className="af-im-provider af-im-pick-row"
                    ref={opt.provider === provider ? platformButton : undefined}
                    data-platform={opt.provider}
                    data-available={enabled}
                    data-hide-in-ios-app={open ? undefined : ''}
                    data-testid={`import-tab-${opt.provider}`}
                    aria-disabled={!enabled ? true : undefined}
                    onClick={() => {
                      if (!enabled) return
                      moveFocus.current = true
                      setProvider(opt.provider)
                      setAccount('')
                      reset()
                      setPlatformChosen(true)
                    }}
                  >
                    <PlatformMark provider={opt.provider} className="af-im-mark" />
                    <span className="af-im-provider-text">
                      <span className="af-im-provider-label">{providerPillLabel(opt.label)}
                        {opt.provider === recommended && <small className="af-recommended">{importCopy(es).recommended}</small>}
                      </span>
                      <span className="af-im-soon">{hint}</span>
                    </span>
                    {enabled ? (
                      <ChevronRight className="af-im-pick-chevron" size={20} aria-hidden />
                    ) : null}
                  </button>
                  </div>
                )
              })}
            </div>
            <div className="af-im-assurance">
              <ShieldCheck size={22} aria-hidden />
              <div>
                <p>{copy.readOnly}</p>
                <p className="af-im-datause" data-testid="import-data-use">
                  {copy.dataUse}{' '}
                  <a href="/privacy#section-4-2">{copy.dataUseLink}</a>
                </p>
              </div>
            </div>
            <p className="af-im-pick-fresh">
              {copy.startingFresh}{' '}
              <Link href="/create-league" data-testid="import-create-league">
                {copy.create}
              </Link>
            </p>
          </>
        ) : (
          <>
            <button
              type="button"
              className="af-im-back"
              data-testid="import-back-to-platforms"
              aria-label={copy.choosePlatform(providerLabel)}
              onClick={changePlatform}
            >
              <ArrowLeft size={16} aria-hidden /> {copy.change}
              <span className="af-im-sr">{providerPillLabel(providerLabel)}</span>
            </button>
            <div className="af-im-ask af-im-ask--field">
              <PlatformMark provider={provider} className="af-im-mark" />
              <h1 className="af-im-title" ref={fieldHeading} tabIndex={-1}>{provider === 'sleeper' ? importHeadline(importCopy(es).lookupTitle) : headline ? copy[headline.title] : copy.connect(providerLabel)}</h1>
              {providerNote ? <p className="af-im-sub">{provider === 'sleeper' ? importCopy(es).lookupHelp : providerNote}</p> : null}
            </div>
          </>
        )}

        {onPickScreen ? null : (
        <>

        {/*
          ── 6a: why a provider is unavailable ─────────────────────────────────
          ⚠ THIS COMMENT USED TO SAY THE STRIP WAS "DORMANT TODAY AND BUILT ANYWAY
          — every provider in the config is available, so this renders for
          nobody." That was true when it was written and stopped being true on
          2026-08-29, when yahoo was flipped to `available: false`. The strip was
          not dormant after that; it was BROKEN, and the stale comment is a good
          part of why nobody looked — it told every reader the empty result was
          expected.

          Both forms below are live now. Keep this note pointed at the config
          rather than at a count of providers, so it cannot go stale the same way.
        */}
        {/*
          🛑 THE ROW-WIDE STRIP IS GONE. It printed every paused provider's reason under the row
          on EVERY tab, so someone on the Sleeper tab read a Yahoo notice — with copy that had
          stopped being true. A paused tile is now selectable purely to explain itself, and its
          reason renders once, in the "selected?" strip below, only while it is the selected tile.
        */}

        {/*
          ⚠ KEPT, AND I WAS WRONG TO CALL IT UNREACHABLE. The comment above the row
          list says this branch cannot fire, which is true of both production
          callers — /import falls an unavailable `?provider=` back to sleeper, and
          /core passes no provider at all. It is NOT true of the component's own
          API, which takes `defaultProvider` from anyone who renders it, and the 6a
          suite exercises exactly that. A third caller added without the fallback
          would land someone on a blocked provider with no field and, without this,
          no explanation either.

          It says more than the row line does — the provider is the one you are
          looking at, so it gets the "selected?" framing and a full sentence rather
          than a footnote.
        */}
        {yahooViaPaste ? (
          /*
            Yahoo is not live, but this account has the copy-paste way in (lib/yahoo/yahooAvailability.ts).
            A "coming soon" sentence here buried the one path that works under three dead ends.
          */
          <div className="af-im-blocked af-im-blocked--selected af-im-ys-cta" role="status">
            <span className="af-im-blocked-line">
              <span className="af-label">Yahoo</span>
              <span>Bring your league in now by copying a few pages from Yahoo.</span>
            </span>
            <button type="button" className="af-im-fx-go" onClick={openYahooCopyPaste}>
              Import by copy-paste →
            </button>
          </div>
        ) : !selectable ? (
          <p className="af-im-blocked af-im-blocked--selected" role="status">
            <span className="af-im-blocked-line">
              <span className="af-label">{providerLabel} selected?</span>
              <span>
                {importComingSoonMessage(provider)}
              </span>
            </span>
          </p>
        ) : fantraxNotice ? (
          /* The form stays: this clears itself, and the first person to try after that should get through. */
          <p className="af-im-blocked af-im-blocked--selected" role="status" data-testid="import-fantrax-paused">
            <span className="af-im-blocked-line">
              <span className="af-label">Fantrax</span>
              <span>{copy.fantraxPaused}</span>
            </span>
          </p>
        ) : null}

        {/* ── Step 2: the provider's own field ──────────────────────── */}
        {/* `phase.k !== 'done'` used to guard this; `done` is now a takeover phase,
            so this whole block is already unmounted then and the test was dead. */}
        {selectable ? (
          <div className="af-im-field-block">
            {provider === 'sleeper' && <div className="af-lookup-trust"><ShieldCheck size={18} aria-hidden />{importCopy(es).safeLookup}</div>}
            {seasonPicker}
            {field ? (
              <label className="af-im-field">
                <span className="af-label">
                  {copy.fieldLabel(provider, field.label)}
                </span>
                {/*
                  ⚠ THE ACTION SITS ON THE FIELD'S ROW, NOT UNDER IT. The submit
                  used to be a separate block below the help text, so the thing you
                  press after typing was two paragraphs away from the thing you
                  typed into — and on the one screen whose entire job is "type this,
                  press that". 6a puts them on one row; the button drops beneath the
                  input on narrow screens, where a row would squeeze both.
                */}
                <span className="af-im-field-row">
                  <input
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    aria-label={copy.fieldLabel(provider, field.label)}
                    placeholder={field.placeholder}
                    value={account}
                    disabled={lookupBusy}
                    data-testid="import-discovery-account"
                    onChange={(e) => {
                      if (provider === 'sleeper' && phase.k === 'idle') discoverSeq.current++
                      setAccount(e.target.value)
                      setError((prev) => (prev === EMPTY_LEAGUE_ID_ERROR ? null : prev))
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return
                      e.preventDefault()
                      if (lookupBusy) return
                      if (canDiscover) void runDiscover(account.trim())
                      else if (account.trim()) void runPreview(account.trim())
                    }}
                  />
                  {submitButton}
                </span>
                {/*
                  ⚠ THE WRONG-BOX PASTE. An ESPN link in the Sleeper box, a Fantrax link in the ESPN
                  box — the import then fails with a sentence about the WRONG platform, which is the
                  most confusing failure on the screen. A pasted LINK names its platform by host, so
                  say so and offer the switch; bare ids are never guessed at (see the helper).
                */}
                {pastedProvider && pastedProvider !== provider ? (
                  <span className="af-im-wrongbox" role="status">
                    <span>
                      That looks like a{/^[aeiou]/i.test(getImportProviderLabel(pastedProvider)) ? 'n' : ''}{' '}
                      <strong>{getImportProviderLabel(pastedProvider)}</strong> link
                      {isOpen(pastedProvider)
                        ? pastedProvider === 'sleeper'
                          ? ' — Sleeper connects by username, not a link.'
                          : '.'
                        : ` — ${getImportProviderLabel(pastedProvider)} import is coming soon.`}
                    </span>
                    {isOpen(pastedProvider) ? (
                      <button
                        type="button"
                        className="af-im-wrongbox-btn"
                        onClick={(e) => {
                          e.preventDefault()
                          const typed = account
                          setProvider(pastedProvider)
                          reset()
                          // A Sleeper league link is not a username; every other box takes the link.
                          setAccount(pastedProvider === 'sleeper' ? '' : typed)
                        }}
                      >
                        Switch to {providerPillLabel(getImportProviderLabel(pastedProvider))} &rarr;
                      </button>
                    ) : null}
                  </span>
                ) : null}
                {provider === 'mfl' ? (
                <span className="af-im-field-help">
                  {/*
                    ⚠ "CONNECT ESPN ABOVE" IS WRONG ONCE ESPN IS CONNECTED — it tells
                    someone to do a thing the green badge two rows up says they have
                    already done, which reads as the badge being wrong. The static
                    map cannot know, so the one provider whose help depends on live
                    state gets it swapped here.
                  */}
                  {/* Phase 4: the rest of this help now opens from "Where do I find it?". */}
                  <Link href={MFL_KEY_HREF} className="af-im-error-link" data-testid="import-mfl-key-link">
                    Save your MFL API key →
                  </Link>
                </span>
                ) : null}
              </label>
            ) : (
              <div className="af-im-field">
                <span className="af-label">Yahoo account</span>
                <p className="af-im-field-help">
                  Yahoo lists leagues from the account you connect — there is no username to enter.
                  You will be sent to Yahoo to approve read-only access.
                </p>
                {/*
                  ⚠ A SECOND WAY IN, BECAUSE THE FIRST ONE CAN FAIL AND USED TO BE
                  THE ONLY ONE OFFERED. Yahoo was the single provider on this screen
                  with no way to name a league directly, so when the account-wide
                  list came back refused there was nothing else to try — the tile
                  was a dead end with a working path sitting unused behind it.

                  Deliberately secondary. Connecting is still the good path: it
                  names every league at once and asks nothing of the user. This is
                  for when that path is the broken one.
                */}
                <span className="af-label af-im-yahoo-alt">Or paste one league ID</span>
                <input
                  type="text"
                  placeholder="123456, or paste the league URL"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    if (lookupBusy) return
                    const typed = account.trim()
                    if (typed) void runPreview(toYahooLeagueKey(typed))
                    else void runDiscover('')
                  }}
                />
                <span className="af-im-field-help">
                  The number in your league&rsquo;s address —
                  football.fantasysports.yahoo.com/f1/<strong>123456</strong>/2. Paste the number or
                  the whole link. This asks Yahoo for that one league instead of for all of them, so
                  it still works when the list above does not.{' '}
                  {`A bare number is read as football. For ${yahooSportWords(yahooAllSports, { exceptFootball: true })}, paste the whole link.`}
                </span>
              </div>
            )}

            {/*
              ── Fantrax: connect once, then there is nothing to type.
              A league id is public and says nothing about who is asking, which is why
              that path has to follow up with "which team is yours". A Secret ID is the
              one thing Fantrax offers that identifies a PERSON, so `getLeagues` returns
              the caller's leagues AND the teams they own in them — no league id, no
              season, no sport, no team picker.
              It posts to the SAME /api/league/auth every other provider's credentials
              use (platform `fantrax`, encrypted `apiKey`), so nothing new stores it and
              it never rides in an import request body.
            */}
            {provider === 'fantrax' ? (
              <details className="af-im-door">
                <summary>{copy.secretOption}</summary>
                <div className="af-im-field">
                  <span className="af-label">Fantrax Secret ID</span>
                  <input
                    type="password"
                    aria-label="Fantrax Secret ID"
                    placeholder="paste your Secret ID"
                    value={fxSecret}
                    autoComplete="off"
                    onChange={(e) => setFxSecret(e.target.value)}
                  />
                  <button
                    type="button"
                    className="af-btn af-btn--ghost"
                    disabled={fxSaving || phase.k === 'discovering'}
                    onClick={() => {
                      const secret = fxSecret.trim()
                      if (!secret) {
                        setError('Paste your Fantrax Secret ID first.')
                        return
                      }
                      setError(null)
                      setFxSaving(true)
                      void (async () => {
                        try {
                          const res = await fetch('/api/league/auth', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ platform: 'fantrax', apiKey: secret }),
                          })
                          if (!res.ok) {
                            const body = (await res.json().catch(() => null)) as { error?: string } | null
                            setError(body?.error || 'That Secret ID could not be saved.')
                            return
                          }
                          // Cleared on success: it is a credential, and it is stored now.
                          setFxSecret('')
                          await runDiscover('')
                        } catch {
                          setError('Could not reach the server to save that Secret ID.')
                        } finally {
                          setFxSaving(false)
                        }
                      })()
                    }}
                  >
                    {fxSaving ? 'Connecting…' : 'Connect Fantrax and list my leagues'}
                  </button>
                  <span className="af-im-field-help">
                    Find your Secret ID on your Fantrax profile. We store it encrypted and use it
                    for read-only access to find your leagues and teams.
                  </span>
                </div>
              </details>
            ) : null}

            {/*
              ── 6b: ESPN connects HERE, not on another page ─────────────────
              ⚠ THE OLD ANSWER WAS A LINK OUT, AND A LINK OUT ENDS THE IMPORT.
              ESPN is the one provider on this screen that cannot be read without a
              connection — commissionerGate resolves your team from the SWID cookie,
              so a PUBLIC ESPN league needs one too. Pointing at /settings meant:
              leave with no league id in hand, connect, find your way back, start over.

              ⚠ GUIDED ORDER (2026-11-08): league box → Test connection → this step. The
              panel is still on screen from the start — it is a prerequisite for every
              ESPN import and must not be taught by failure — but it now sits AFTER the
              league box, and its heading follows the test: "private league", "confirm
              your team", "reconnect". The test is what moves someone here, not an error.
            */}
            {provider === 'espn' ? (
              <EspnLeagueCheck leagueInput={account} espnConnected={espnConnected} onStatus={setEspnCheck} />
            ) : null}
            {/*
              Phase 4: the step-by-step guide is a door, closed. Most people know their username or can
              copy a link; the ones who cannot open it. (It used to fill the right-hand column on a
              wide screen and sit between the platform and the field on a phone.)
            */}
            {/* While Fantrax refuses us, its guide would only walk people through the two ways in that fail. */}
            {fantraxNotice ? null : <details className="af-im-door" data-testid="import-where-door">
              <summary>{copy.findHelp}</summary>
              {field ? <p className="af-im-door-lead">{provider === 'espn' && espnConnected === true
                ? 'ESPN is connected, so paste a league ID — the leagueId= number in your league URL — and we will read it as you. Paste either. We never ask for your ESPN password.'
                : field.help}</p> : null}
            <ImportGuide
                provider={provider}
                providerLabel={providerLabel}
                available={selectable}
                espnConnected={espnConnected}
                pausedNote={
                  yahooViaPaste
                    ? {
                        title: 'By copy-paste for now',
                        body: (
                          <>
                            Yahoo&rsquo;s direct connection isn&rsquo;t open yet. Copy two pages from your league &mdash;
                            settings and standings &mdash; into the checklist and it imports. On a computer, the Send to
                            AllFantasy bookmark makes it one click per page.
                          </>
                        ),
                      }
                    : undefined
                }
                mark={
                  <PlatformMark provider={provider} className="af-provider-compact" />
                }
              />
            </details>}
            {provider === 'espn' ? (
              /*
                Phase 4: the cookie step is a door. A public league never needs it, so it starts
                closed, and opens itself when the league check says this league does need it.
              */
              <details className="af-im-door af-im-door--espn" ref={espnDoorRef} data-testid="import-espn-door">
                <summary>
                  {espnConnected === true ? 'ESPN is connected' : 'Private league? Connect ESPN once, on a computer'}
                </summary>
              <div
                className="af-im-espn"
                data-connected={espnConnected === true ? 'true' : 'false'}
                data-check={espnCheck.k}
              >
                {espnConnected === true ? null : (
                  <p className="af-im-espn-lead">
                    <span className="af-label">
                      {espnCheck.k === 'needs_cookies'
                        ? 'Step 2 · Private league — add your ESPN cookies'
                        : espnCheck.k === 'cookies_rejected'
                          ? 'Step 2 · Reconnect ESPN'
                          : espnCheck.k === 'ok'
                            ? 'Optional · Commissioners, connect ESPN'
                            : 'Step 2 · Connect ESPN (private leagues and commissioners)'}
                    </span>
                    {/*
                      Owner decision 2026-11-08: a PUBLIC league imports without cookies — the member
                      picks their team (`espnPublicMemberImport.ts`). This used to say every league
                      needs cookies "public ones included", which was true until that change and is
                      now the thing most likely to send someone on a detour they do not need.
                    */}
                    <span>
                      Public league and you are not the commissioner? Skip this &mdash; press Connect
                      above and pick your team. Private leagues, and commissioners who want invites
                      and team assignments, connect ESPN with two browser cookies: ESPN has no sign-in
                      for other apps, so we read the league as you. They are stored encrypted, only
                      used to read, and you can disconnect ESPN at any time.
                    </span>
                  </p>
                )}
                <EspnConnectPanel onConnectedChange={handleEspnConnectedChange} leagueInputForTest={account} />
              </div>
              </details>
            ) : null}

            {/*
              Yahoo's block renders its own input above and has no `field`, so the
              action stays a standalone row there — it is the only branch where
              pressing the button with nothing typed is the NORMAL path.
            */}
            {field ? null : submitButton}

            {phase.k === 'discovering' ? <Working label="Looking up your leagues…" /> : null}

            {verifyGate ? (
              <ImportVerifyGate
                email={viewerEmail ?? null}
                returnTo={verifyReturnTo(provider, verifyGate, initialPairWith)}
                step={verifyGate.k === 'row' ? 'bulk' : verifyGate.k}
                autoResume={verifyGate.k === 'discover' || verifyGate.k === 'preview'}
                resuming={verifyResuming}
                onResume={() => void resumeAfterVerify()}
              />
            ) : null}

            {error ? (
              <div className="af-im-error" role="alert" ref={errorRef}>
                <p className="af-im-error-text">{error}</p>
                {provider === 'mfl' && /MFL API key/i.test(error) ? (
                  <Link href={MFL_KEY_HREF} className="af-im-error-link" data-testid="import-mfl-key-error-link">
                    Save your MFL API key in Settings → Connected Accounts →
                  </Link>
                ) : needsConnectionSetup(error) ? (
                  provider === 'yahoo' ? (
                    /*
                      Yahoo used to send the user to /leagues to "connect in League Sync",
                      which meant: leave this screen, find the sync dashboard, authorise,
                      then come back here and start over. Six pages to import one league.
                      This starts the OAuth directly and returns to this screen, already
                      on the Yahoo tab. Plain <a>, not <Link> -- the target is an API
                      route that answers with a redirect, so client-side nav must not
                      intercept it.
                    */
                    <a
                      href={YAHOO_CONNECT_HREF}
                      className="af-im-error-link"
                    >
                      Connect Yahoo →
                    </a>
                  ) : provider === 'espn' ? (
                    /*
                      ⚠ NO LINK, DELIBERATELY. This used to read "Connect ESPN in
                      Settings →" and navigate away mid-import; the connect panel is
                      now a few rows up this same card, so a link would send someone
                      to a second copy of a control already on screen. The sentence
                      points at it instead.

                      (It pointed at /leagues before that, which was worse again —
                      League Sync has no ESPN control on it at all, so a solvable
                      setup step read as "import is broken".)

                      ⚠ NAME A LABEL THE PANEL ACTUALLY SHOWS. It said "Use 'Connect
                      ESPN' above", and EspnConnectPanel has no control with that
                      label. While the extension is unpublished the only way in is
                      "Save ESPN cookies" inside the collapsed "Manual fallback";
                      once connected, the panel shows "Update cookies" instead.
                    */
                    <span className="af-im-error-link af-im-error-here">
                      {espnConnected === true ? (
                        <>Use &ldquo;Update cookies&rdquo; above, on a desktop browser.</>
                      ) : (
                        <>
                          Open &ldquo;Manual fallback&rdquo; above and press &ldquo;Save ESPN
                          cookies&rdquo;, on a desktop browser.
                        </>
                      )}
                    </span>
                  ) : provider === 'sleeper' ? (
                    /* The gate's sentence already says where: the username box on this screen.
                       A League Sync link beside it would be a second, contradictory instruction. */
                    null
                  ) : (
                    <Link href="/leagues" className="af-im-error-link">
                      Connect your accounts in League Sync →
                    </Link>
                  )
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/*
          Phase 4 removed the foot of this card: the "What we read / What we never do" box, the
          Fantrax CSV link (the CSV door still opens under the Fantrax screen itself) and the
          college-league link (that pairing lives at /core/connect-leagues and on the done screen).
        */}
        {/*
          On the Yahoo screen only. It sat under every platform's form while only allowlisted accounts
          could see it; open to everyone, a Yahoo link under the Sleeper or ESPN form is one of the
          cross-platform foot links Phase 4 removed. Both ways to open it are on the Yahoo screen.
        */}
        {provider === 'yahoo' ? <YahooSnapshotImport /> : null}
        </>
        )}
      </section>
      )}

      {history === null && onPickScreen && (
        <p className="af-im-note" role="status">
          {copy.historyError}{' '}
          <button type="button" className="af-im-fold-btn" onClick={() => void readHistory(true)}>{copy.retryHistory}</button>
        </p>
      )}


      {/*
        The CSV upload stays, as the second way in rather than the only one.
        Importing now runs from a league id, but an export still carries seasons
        the live API does not expose, and a league whose id will not read (a
        format the fxea API does not serve) has nowhere else to go.
      */}
      {/*
        ⚠ COLLAPSED, NOT DELETED. As a always-open panel this was the first thing a
        Fantrax importer met — a username field, a season, a sport, a file picker — and
        its own heading told them the league-id path did not exist. On a phone, "export
        CSVs from Fantrax and upload them" is where the import ends.
        The capability is still worth keeping for exactly the reason above: an export
        carries past seasons the live API does not expose, and a league whose id will not
        read has nowhere else to go. So it stays one click away instead of in the way.
      */}
      {provider === 'fantrax' && !onPickScreen && !importTakeover ? (
        <details className="af-im-fx-disclosure" open={fantraxPaused || undefined}>
          <summary className="af-im-fx-link">{fantraxPaused ? copy.fantraxCsvPaused : copy.fantraxCsv}</summary>
          <FantraxUpload
            liveReadsPaused={fantraxPaused}
            reviewLabel={importCopy(es).reviewImport}
            onReview={(snapshotId) => void runPreview(`id:${snapshotId}`)}
          />
        </details>
      ) : null}

      {/*
        What an import cannot bring, and where it goes instead. Fantrax's API has no completed-trade
        feed and lists future picks for rounds 1-4 only, so both arrive through the commissioner's
        trade-history upload — which lives on a different screen that nothing here pointed to.

        ⚠ IT NAMES THE EXPORT, BECAUSE THE WRONG ONE IS ONE CLICK AWAY. Fantrax's Transactions page
        offers Trades and Claims/Drops side by side and downloads either under a near-identical file
        name. The Claims/Drops file is refused by the uploader ("missing columns: From, To"), which
        reads as the upload being broken rather than as the wrong file.
      */}
      {provider === 'fantrax' && !onPickScreen && !importTakeover ? (
        <details className="af-im-fx-disclosure">
          <summary className="af-im-fx-link">After importing: add trades and later-round picks</summary>
          <div className="af-im-fx-after">
            <p>
              Fantrax does not share completed trades, or future draft picks past round 4. A
              commissioner can add both for an NFL league:
            </p>
            <ol>
              <li>
                On Fantrax, open Transactions &rarr; History, choose <strong>Trades</strong> (not
                Claims/Drops) and download the CSV.
              </li>
              <li>
                Here, open the league&rsquo;s Commissioner screen and go to &ldquo;Trades and draft
                archive&rdquo;.
              </li>
              <li>
                Choose &ldquo;Upload trade history CSV&rdquo; and pick the file with{' '}
                <strong>Trade</strong> in its name.
              </li>
            </ol>
            <p>Uploading the same file again does not add a trade twice.</p>
          </div>
        </details>
      ) : null}

      {/* ── Attestation gate ────────────────────────────────────────── */}
      {phase.k === 'attest' ? (
        <section className="af-im-card af-im-card--attest" ref={outcomeRef}>
          <span className="af-im-kicker">{importCopy(es).previewLabel}</span>
          <header className="af-im-preview-head">
            <span className="af-im-attest-mark" aria-hidden>
              !
            </span>
            <h2 className="af-label">One confirmation first</h2>
          </header>
          <p className="af-im-attest">{phase.message}</p>
          <div className="af-im-actions">
            <button
              type="button"
              className="af-btn af-im-submit"
              /*
                ⚠ STRAIGHT TO THE COMMIT, WITH THE ATTESTATION. This used to re-run the PREVIEW,
                which returned to "Ready to import" and made the person press Import a second
                time for a confirmation they had just given.
              */
              onClick={() => void runCommit(phase.sourceId, true, false, phase.claimTeamId ?? null)}
            >
              Confirm and continue
            </button>
            {/*
              Backing out of ONE league's confirmation must not discard the other
              fifty-four. `reset` still applies when this panel was reached without a
              discovered list (a deep link, or a pasted league ID).
            */}
            <button
              type="button"
              className="af-btn af-btn--ghost"
              onClick={leagues.length > 0 ? backToList : reset}
            >
              Cancel
            </button>
          </div>
          <ReadOnlyPromise />
        </section>
      ) : null}

      {/* ── Preview, then commit ────────────────────────────────────── */}
      {phase.k === 'preview' ? (
        <section
          className="af-im-card af-im-card--preview"
          data-blocked={phase.importBlockedReason ? 'true' : undefined}
          ref={outcomeRef}
        >
          <header className="af-im-preview-head">
            <PlatformMark provider={provider} className="af-provider-compact" />
            <h2 className="af-label">
              {previewImportState(provider, phase).blocked ? 'Preview only' : 'Ready to import'}
            </h2>
          </header>
          <h2 className="af-im-league-name af-im-preview-name">{phase.leagueName}</h2>
          <p className="af-im-field-help">
            {importCopy(es).previewCopy} {providerLabel}.
          </p>
          {phase.review ? (
            <ImportReviewPanel
              embedded
              guidance={importCopy(es)}
              review={phase.review}
              provider={provider}
              blockedReason={phase.importBlockedReason}
              onRerun={() => void runPreview(phase.sourceId, phase.attested)}
              onReviewStateChange={onReviewStateChange}
            />
          ) : null}
          {phase.review && !phase.importBlockedReason && !previewImportState(provider, phase).espnMember ? (
            <ImportLeagueTypePicker
              review={phase.review}
              detectedId={phase.review.league.leagueType}
              detectedLabel={phase.review.league.leagueTypeLabel}
              value={leagueTypeChoice}
              onChange={setLeagueTypeChoice}
            />
          ) : null}
          {phase.review && !phase.importBlockedReason && !previewImportState(provider, phase).espnMember && askOtherHalf ? (
            <ImportOtherHalfPicker
              sport={phase.review.league.sport}
              preferLeagueId={initialPairWith ?? null}
              value={otherHalf}
              onChange={setOtherHalf}
            />
          ) : null}
          {phase.review && !phase.importBlockedReason && !previewImportState(provider, phase).espnMember && showRookieDraft ? (
            <ImportRookieDraftQuestion
              season={phase.review.league.season}
              fromPlatform={phase.review.league.rookieDraftFromPlatform}
              platformLabel={providerLabel}
              value={rookieDraftDone}
              onChange={setRookieDraftDone}
            />
          ) : null}
          {/*
            ── What you are about to get ──────────────────────────────────────────
            Rendered ONLY when the preview actually said something. `phase.coverage` is null both
            for a preview that carried no summary and for one reporting no gaps at all, and in
            both cases silence is correct: the first because we do not know, the second because a
            complete import has nothing to warn about and a green "everything arrived" panel on
            every import is noise that trains people to skip it.

            The sentence says what did not come across and names the platform it came from,
            without claiming the platform lacks it (it used to, and that was not always true). That
            wording comes from `summarizeImportCoverage`, the same function that writes the
            post-import banner, so what someone reads here cannot disagree with what they read
            afterwards.
          */}
          {phase.coverage ? (
            <div className="af-im-coverage" data-testid="import-preview-coverage">
              {phase.coverage.sentence ? (
                <p className="af-im-field-help af-im-coverage-sentence">{phase.coverage.sentence}</p>
              ) : null}
              {phase.coverage.missing.length > 0 ? (
                <p className="af-im-field-help">
                  <strong>Not available:</strong>{' '}
                  {labelCoverageKeys(phase.coverage.missing)}
                </p>
              ) : null}
              {phase.coverage.partial.length > 0 ? (
                <p className="af-im-field-help">
                  <strong>Partial:</strong>{' '}
                  {labelCoverageKeys(phase.coverage.partial)}
                </p>
              ) : null}
            </div>
          ) : null}
          {/*
            ── What comes across, bucket by bucket ─────────────────────────────────
            A LIST, and the state is WORDS ("Partial", "Not included"), never colour alone.
          */}
          {phase.coverageRows.length > 0 ? (
            <p className="af-im-coverage-tally af-num" aria-hidden>
              {[
                `${phase.coverageRows.filter((r) => r.state === 'full').length} included`,
                phase.coverageRows.some((r) => r.state === 'pending')
                  ? `${phase.coverageRows.filter((r) => r.state === 'pending').length} after import`
                  : null,
                phase.coverageRows.some((r) => r.state === 'partial')
                  ? `${phase.coverageRows.filter((r) => r.state === 'partial').length} partial`
                  : null,
                phase.coverageRows.some((r) => r.state === 'missing')
                  ? `${phase.coverageRows.filter((r) => r.state === 'missing').length} not available`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
          {phase.coverageRows.length > 0 ? (
            <ul
              className="af-im-coverage-list"
              aria-label="What this import brings across"
              data-testid="import-preview-coverage-list"
            >
              {phase.coverageRows.map((row) => (
                <li key={row.key} className="af-im-field-help" data-state={row.state}>
                  <strong>{row.label}</strong>: {COVERAGE_STATE_TEXT[row.state]}
                  {row.state === 'pending' && row.count != null
                    ? row.key === 'tradeHistory' ? ` (${row.count} this season)` : ` (${row.count} prior seasons)`
                    : row.count != null && row.state !== 'missing' ? ` (${row.count})` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          {/*
            ── Which team is yours? ────────────────────────────────────────────────
            Same rows and the same "This is my team" button as Fantrax's discovered list. The
            choice is sent with the commit, validated server-side against this league's rosters,
            and used ONLY to claim that one team in the league this import creates.
          */}
          {/*
            ── ESPN: who runs this league? ─────────────────────────────────────────
            Only for a public league we could read but not prove membership in. "ESPN runs it" and
            "someone else" import with no cookies as a member; "I'm the commissioner" needs proof.
          */}
          {previewImportState(provider, phase).espnAsk && espnJoinProof !== phase.sourceId ? (
            <fieldset className="af-im-runby" data-testid="import-espn-run-by">
              <legend className="af-label">Who&rsquo;s the commissioner of this league on ESPN?</legend>
              {ESPN_RUN_BY_OPTIONS.map((o) => (
                <label
                  key={o.value}
                  className="af-im-runby-option"
                  data-selected={phase.espnRunBy === o.value ? 'true' : undefined}
                >
                  <input
                    type="radio"
                    name="espn-run-by"
                    value={o.value}
                    checked={phase.espnRunBy === o.value}
                    data-testid={`import-espn-run-by-${o.value}`}
                    onChange={() =>
                      setPhase((prev) =>
                        prev.k === 'preview' ? { ...prev, espnRunBy: o.value, claimTeamId: null } : prev,
                      )
                    }
                  />
                  <span className="af-im-runby-text">
                    <strong>{o.label}</strong>
                    <span className="af-im-field-help">{o.help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {phase.teams && previewImportState(provider, phase).showPicker ? (
            <div data-testid="import-preview-team-pick">
              <h3 className="af-label">Which team is yours?</h3>
              <p className="af-im-field-help">
                {previewImportState(provider, phase).espnMember ? (
                  <>
                    Pick yours and it shows up as yours on AllFantasy. If someone already claimed it,
                    connecting ESPN proves it&rsquo;s yours and moves it to you.
                  </>
                ) : (
                  <>
                    {providerLabel} doesn&rsquo;t tell us which team you manage. Pick yours so this
                    league shows up as yours on AllFantasy.
                  </>
                )}
              </p>
              {phase.teams.length >= IMPORT_SEARCH_MIN_ROWS ? (
                <div className="af-im-field af-im-list-search">
                  <input
                    type="search"
                    inputMode="search"
                    enterKeyHint="search"
                    value={teamSearch}
                    onChange={(e) => setTeamSearch(e.target.value)}
                    placeholder="Search by team or manager name"
                    aria-label="Search teams"
                    data-testid="import-preview-team-search"
                  />
                </div>
              ) : null}
              {teamSearch.trim() && !phase.teams.some((t) => matchesImportSearch(teamSearch, [t.teamName, t.ownerName])) ? (
                <p className="af-im-field-help" role="status" data-testid="import-preview-team-search-empty">
                  No team matches &ldquo;{teamSearch.trim()}&rdquo;. Try the manager&rsquo;s name, or clear the search.
                </p>
              ) : null}
              <ul className="af-im-league-list">
                {/* The picked team stays on screen whatever is typed, so the choice is never hidden. */}
                {phase.teams.filter((t) => phase.claimTeamId === t.teamId || matchesImportSearch(teamSearch, [t.teamName, t.ownerName])).map((t) => {
                  const picked = phase.claimTeamId === t.teamId
                  /* A commissioner's team is claimable only with proof — the server refuses it too. */
                  const locked = previewImportState(provider, phase).espnMember && t.commissionerTeam === true
                  return (
                    <li key={t.teamId} className="af-im-league" data-picked={picked ? 'true' : undefined}>
                      <span className="af-im-league-main">
                        <span className="af-im-league-name">{t.teamName}</span>
                        {t.ownerName ? <span className="af-im-league-meta">{t.ownerName}</span> : null}
                      </span>
                      <button
                        type="button"
                        className="af-btn af-btn--ghost af-im-league-btn"
                        aria-pressed={picked}
                        disabled={locked}
                        title={locked ? 'Commissioner team: connect ESPN to claim it' : undefined}
                        data-testid={`import-preview-team-${t.teamId}`}
                        onClick={() =>
                          setPhase((prev) =>
                            prev.k === 'preview' ? { ...prev, claimTeamId: t.teamId } : prev,
                          )
                        }
                      >
                        {locked ? 'Commissioner — connect ESPN' : picked ? 'Your team' : 'This is my team'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}
          {phase.importBlockedReason && !previewImportState(provider, phase).espnAsk ? (
            <p className="af-im-field-help" role="status" data-testid="import-preview-blocked">
              {phase.importBlockedReason}
            </p>
          ) : null}
          {previewImportState(provider, phase).espnAsk && phase.espnRunBy === 'me' ? (
            <>
              <p className="af-im-field-help" role="status" data-testid="import-preview-blocked">
                Connect ESPN above so we can confirm you run this league &mdash; it takes about two
                minutes on a computer. Then press Import: you&rsquo;ll get invites, team assignments and
                the commissioner tools.
              </p>
              {/*
                The phone path (2026-11-15). A commissioner on Android sat on the cookie step polling
                for a connection a phone can never make, and left. A code on their ESPN team proves
                the same thing the cookie does — control of that team — and the gate finds it on the
                next preview by itself (`lib/league-import/espn/espnTeamCode.ts`).
              */}
              <EspnTeamCodeVerify
                leagueInput={phase.sourceId}
                onVerified={() => void runPreview(phase.sourceId, phase.attested)}
              />
            </>
          ) : null}
          {previewImportState(provider, phase).espnAsk && espnJoinProof === phase.sourceId ? (
            <div data-testid="import-espn-join-proof">
              <p className="af-im-field-help" role="status">
                <strong>Your commissioner already set this league up on AllFantasy.</strong> Confirm which
                team is yours and you&rsquo;ll join their league on your own team.
              </p>
              <EspnTeamCodeVerify
                leagueInput={phase.sourceId}
                onVerified={() => void runPreview(phase.sourceId, phase.attested)}
              />
            </div>
          ) : null}
          {/*
            ── Are you the commissioner? ───────────────────────────────────────────
            Only when the server says it cannot tell (Fantrax reports no commissioner). Unticked by
            default: most people importing are members, and a member is never asked to claim more.
          */}
          {phase.canConfirmCommissioner && !phase.importBlockedReason ? (
            <label className="af-im-field-help" data-testid="import-preview-commissioner">
              <input
                type="checkbox"
                checked={phase.attested}
                onChange={(e) => {
                  const attested = e.target.checked
                  setPhase((prev) => (prev.k === 'preview' ? { ...prev, attested } : prev))
                }}
              />{' '}
              I&rsquo;m the commissioner of this league on {providerLabel}. You&rsquo;ll get the
              commissioner tools here.
            </label>
          ) : null}
          <div className="af-im-actions">
            <button
              type="button"
              className="af-btn af-im-submit"
              disabled={
                previewImportState(provider, phase).blocked ||
                previewImportState(provider, phase).needsPick ||
                // The review's own gate: nothing blocking left, open warnings acknowledged.
                Boolean(phase.review && reviewState && !reviewState.ready)
              }
              // The second half of the contract described on the row button above:
              // `import-commit` is the step the canonical import spec proves.
              data-testid="import-commit"
              onClick={() => {
                reviewState?.markConfirmed()
                void runCommit(
                  phase.sourceId,
                  phase.attested,
                  false,
                  phase.claimTeamId,
                  previewImportState(provider, phase).espnMember ? phase.espnRunBy : null,
                )
              }}
            >
              {previewImportState(provider, phase).espnAsk && espnJoinProof === phase.sourceId
                ? 'Confirm your team first'
                : importButtonLabel(provider, phase)}
            </button>
            <button
              type="button"
              className="af-btn af-btn--ghost"
              onClick={leagues.length > 0 ? backToList : reset}
            >
              Back
            </button>
          </div>
          <ReadOnlyPromise />
        </section>
      ) : null}

      {/* ── 6c: Importing ───────────────────────────────────────────── */}
      {importTakeover && phase.k !== 'done' ? (
        <section className="af-im-card">
          <ImportProgress
            provider={provider}
            providerLabel={providerLabel}
            accountLabel={accountLabel || (provider === 'sleeper' ? account.trim() : null)}
            steps={progressSteps}
            note={
              <>
                Nothing on {providerLabel} changes while this runs. I&rsquo;m building a
                read-only copy &mdash; your lineups, rosters and trades stay exactly as they
                are over there.
              </>
            }
          />
        </section>
      ) : null}

      {/* ── 6d: Done ────────────────────────────────────────────────── */}
      {phase.k === 'done' ? (
        <section className="af-im-card" ref={outcomeRef}>
          <ImportDone
            provider={provider}
            providerLabel={providerLabel}
            /*
              ⚠ THE LAST STEP OF AN IMPORT MUST NOT LAND ON THE OLD SURFACE.
              This once sent a manager who had just finished importing to the
              legacy league page, so the first thing they saw of their new league
              was the screen /core replaces — and it read as the import having gone
              somewhere wrong. The rule outlived the refactor that moved the button
              into ImportDone, so it is restated where the href actually is.
            */
            leagueHref={phase.leagueId ? `/core?league=${phase.leagueId}` : null}
            stats={doneStats}
            issue={doneIssue}
            noteText={
              phase.joinedExisting
                ? phase.joinedAs === 'co_owner'
                  ? `${phase.leagueName} was already on AllFantasy. You've been added to the team you share, as its co-owner. Nothing was changed on ${providerLabel}.`
                  : phase.joinedAs === 'viewer'
                    ? `${phase.leagueName} was already on AllFantasy. You don't have a team in it right now, so you've been added as a viewer: you can follow the league and its chat. Nothing was changed on ${providerLabel}.`
                    : `${phase.leagueName} was already on AllFantasy — you've been added as your team. Nothing was changed on ${providerLabel}, and nothing of yours was re-imported.`
                : phase.skipped
                  ? 'This league was already imported, so nothing was re-read and nothing was overwritten. Re-import it below if it is missing data.'
                  : phase.pastedCopyNowLive
                    ? `${phase.leagueName} is the league you pasted. It now updates from ${providerLabel} by itself, with its teams, chat and settings as you left them.`
                    : `${phase.leagueName} is ready in AllFantasy. Your league on ${providerLabel} is unchanged.`
            }
            sourceLink={doneSourceLink}
            note={doneChimmyNote}
            chimmyAction={
              phase.leagueId
                ? { href: postImportChimmyHref(phase.leagueId, phase.sport), label: 'Have Chimmy check your lineup' }
                : null
            }
            /*
              The league type decides how every trade in this league is graded, and the import
              never asked. `alwaysShow`: an ordinary redraft guess is exactly the one to check.
            */
            leagueTypeCheck={phase.leagueId ? <LeagueTypeConfirm leagueId={phase.leagueId} alwaysShow /> : null}
            onImportAnother={changePlatform}
            extraActions={
              <>
                {phase.leagueId && nextActions(phase.leagueId, phase.sport)}
                <button type="button" className="af-im-select-btn" onClick={manageImports}>
                  {importCopy(es).manageSync}
                </button>
            {/*
              The other half from the confirm screen. Linked: say so, by name. Not linked: say why, and
              where to do it instead. "Import it next": the next import opens with this league waiting.
            */}
            {phase.pairLink?.ok ? (
              <p className="af-im-field-help af-im-pair-note" data-testid="import-pair-linked">
                Linked with {phase.pairLink.otherName ?? 'your other league'}. Both halves now open as one league.
              </p>
            ) : phase.pairLink && !phase.pairLink.ok ? (
              <p className="af-im-field-help af-im-pair-note" data-testid="import-pair-failed">
                {phase.pairLink.error} You can link them from{' '}
                <Link href="/core/connect-leagues">Connect leagues</Link>.
              </p>
            ) : null}
            {phase.leagueId && phase.importOtherHalfNext ? (
              <Link
                href={importOtherHalfHref(phase.leagueId)}
                className="af-btn af-done-alt"
                data-testid="import-other-half-next"
                onClick={() => {
                  setAccount('')
                  reset()
                }}
              >
                Import the other half
              </Link>
            ) : null}
            {phase.leagueId && !phase.joinedExisting ? (
              <>
                <Link
                  href={`/core/commissioner?league=${encodeURIComponent(phase.leagueId)}`}
                  className="af-btn af-btn--ghost af-done-alt"
                >
                  Customize your AllFantasy copy
                </Link>
                {canMoveToAllFantasy(provider) ? (
                  <Link
                    href={`/create-league?fromLeague=${encodeURIComponent(phase.leagueId)}`}
                    className="af-btn af-btn--ghost af-done-alt"
                  >
                    Make this league native to AllFantasy
                  </Link>
                ) : null}
              </>
            ) : null}
            {phase.skipped ? (
              <button
                type="button"
                className="af-btn af-btn--ghost af-done-alt"
                onClick={() => void runCommit(phase.sourceId, phase.attested, true)}
              >
                Re-import and refresh
              </button>
            ) : null}
            {/*
              ⚠ THE ONLY WAY BACK TO A DISCOVERED LIST. Both primary actions
              navigate away, so anyone with a second league to add from the same
              lookup had to leave and re-enter /import and wait out discovery again.
            */}
            {leagues.length > 0 ? (
              <button
                type="button"
                className="af-btn af-btn--ghost af-done-alt"
                onClick={backToList}
              >
                Back to your leagues
              </button>
            ) : null}
            {/*
              ⚠ OFFERED, NOT FORCED. Someone who arrived from another flow came here
              to finish THAT one and would otherwise be stranded on a success screen
              with no way back to it.
            */}
            {returnTo ? (
              <Link href={returnTo} className="af-btn af-btn--ghost af-done-alt">
                Back to where you were
              </Link>
            ) : null}
              </>
            }
          />
        </section>
      ) : null}

      {/*
        ── Bring your leaguemates ──────────────────────────────────────────────
        The link is this league's deep link into /import; a leaguemate who imports it is attached
        to their own team by claimExistingLeagueForMember. Not offered to someone who just JOINED
        another account's copy (they are the leaguemate), and not for Fantrax, whose picked row is
        a TEAM — its sourceId would send leaguemates to the importer's own team.
      */}
      {phase.k === 'done' && phase.leagueId && !phase.joinedExisting && provider !== 'fantrax' ? (
        <ImportInviteCard
          provider={provider}
          providerLabel={providerLabel}
          sourceId={phase.sourceId}
          leagueName={phase.leagueName}
        />
      ) : null}

      {/*
        Someone who just joined a league already here: who else made it over, and the league's invite
        link to bring the rest (owner's ask, 2026-11-21). The panel names the managers already in it.
      */}
      {phase.k === 'done' && phase.leagueId && phase.joinedExisting ? (
        <section className="af-im-card" data-testid="import-joined-league-mates">
          <LeagueInvitePanel leagueId={phase.leagueId} leagueName={phase.leagueName} />
        </section>
      ) : null}

      {/* ── Static result frame, design preview only ────────────────── */}
      {forcedState === 'result' ? (
        <section className="af-im-card">
          <header className="af-im-result-head">
            <h2 className="af-label">What we found</h2>
            <span className="af-chip af-num">layout preview</span>
          </header>
          <p className="af-im-empty">
            Layout preview only — reached via <code>?state=result</code>, so no import has run and
            there are no leagues to list. The live flow above fills this from the real import.
          </p>
          <ReadOnlyPromise />
        </section>
      ) : null}
      </section>
    </div>
  )
}

export default ImportV4

