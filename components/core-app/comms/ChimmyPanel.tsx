'use client'

import { yahooSiteFor } from '@/lib/league-links/sourceLinkResolver'
import posthog from 'posthog-js'
import { ChimmyAnalysisPreview } from '@/components/chimmy/ChimmyAnalysisPreview'
import { BracketEvidenceCard } from '@/components/chimmy/BracketEvidenceCard'
import { readBracketEvidence, type BracketEvidence } from '@/lib/chimmy/bracketEvidence'
import { readDeepAnalysisPreview, type DeepAnalysisPreview } from '@/lib/chimmy/deepAnalysisPreview'
import { ChimmyLocalTools } from './ChimmyLocalTools'
import { ChimmyTrades } from './ChimmyTrades'
import { LeagueScopePicker } from './LeagueScopePicker'
import { readScreenshotPreview } from '@/lib/chimmy-chat/screenshotPreview'
import { useScopedConversation } from './useScopedConversation'
import { ArrowUpRight, ImagePlus, PencilLine, RotateCcw, Send, Smile, X } from 'lucide-react'
import { EmojiPicker } from '@/app/dashboard/components/chat/EmojiPicker'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { messagesFor } from '@/lib/i18n/messages'
import { chatWindowMessages } from '@/lib/core-app/messages/chatActivity'
import { chimmyTabMessages } from '@/lib/core-app/messages/chimmyTab'
import { chimmyFollowUpText, chimmyNoteText } from '@/lib/chimmy/chimmyNoteText'
import { ChimmyEvidenceBlock, type ChimmyEvidence } from './ChimmyEvidence'
import { ChimmyRichText } from './ChimmyRichText'
import { ChimmyPictureNotSaved, ChimmyScreenshot } from './ChimmyScreenshot'
import { ChimmyScenarioCard } from './ChimmyScenario'
import { ChimmyAdviceFollow, type ChimmyAdviceRef } from './ChimmyAdviceFollow'
import { ChimmyAnswerRating } from './ChimmyAnswerRating'
import { ChimmyGroundingLine } from './ChimmyGroundingLine'
import { ChimmyCopyActions } from './ChimmyCopyActions'
import { ChimmyFunModeToggle, useChimmyFunMode } from './ChimmyFunMode'
import { ChimmyGif, readChimmyGif } from './ChimmyGif'
import { FUN_MODE_TONE } from '@/lib/chimmy/funMode'
import { PushOptInPrompt } from '@/components/notifications/PushOptInPrompt'
import {
  ChimmyAnswerModeToggle,
  answeredMode,
  answeredModeLabel,
  useChimmyAnswerMode,
  type CoreAnswerMode,
} from './ChimmyAnswerMode'
import { MAX_ADVICE_KEY_LENGTH } from '@/lib/chimmy-advice/adviceKeys'
import { readReadyScenario, type ReadyChimmyScenario } from '@/lib/chimmy/tradeScenarioTypes'
import { readFollowUps } from '@/lib/chimmy/followUps'
import { ChimmyPortfolioCard } from '@/components/chimmy/ChimmyPortfolioCard'
import { readPortfolioState, readPortfolioEvidence, type PortfolioEvidence } from '@/lib/chimmy/portfolio/types'
import { drawerFeedbackSurface, type ChimmyFeedbackValue } from '@/lib/chimmy-chat/feedback-events'
import { questionEntry } from '@/lib/chimmy-context/telemetry/questionEntry'
import {
  describeAllowanceNote,
  describeAnswerAllowance,
  readPlanAllowanceView,
  type ChimmyPlanAllowanceView,
} from '@/lib/chimmy/planAllowanceView'
import { describeOutOfAnswers, type OutOfAnswers } from '@/lib/chimmy/outOfAnswers'
import { isInIosAppWithoutIapClient } from '@/lib/platform/iosApp'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { confirmTokenSpend } from '@/lib/tokens/client-confirm'
import '@/components/core-app/af-comms.css'
import { ImportVerifyGate } from '@/components/core-app/import/ImportVerifyGate'
import type { ChimmyLinkContext } from '@/lib/chimmy/chatPage'
import type { CoreSurfaceKey } from '@/lib/core-app/coreSurface'
import ChimmyActionCard from '@/components/chimmy/ChimmyActionCard'
import ChimmyMusicCard from '@/components/chimmy/ChimmyMusicCard'
import { readMusicCard, type MusicCard } from '@/lib/chimmy/musicCards'
import { readActionCards, type ChimmyActionCard as ChimmyActionCardData } from '@/lib/chimmy-chat/actionCards'
import {
  newerAnswers,
  readAnswerPolish,
  readChimmyFaabCard,
  readChimmyVerdict,
  readProUpsell,
  type ChimmyFaabCard,
  type ChimmyVerdict,
} from '@/lib/chimmy/answerPolish'
import { ChimmyFaabBidCard, ChimmyNewerAnswerTag, ChimmyPastChatsChip, ChimmyProUpsell, ChimmyVerdictChip } from './ChimmyAnswerPolish'

/**
 * Chimmy's private chat — ONE component, shown in two places:
 *
 *   - the Chimmy tab of the comms drawer (`CommsDrawer`, on every /core screen), and
 *   - the full-page `/chimmy/chat` (`app/chimmy/chat/ChimmyChatPageClient.tsx`).
 *
 * ⚠ MOVED HERE, NOT COPIED. It lived inside CommsDrawer.tsx. The owner's call (2026-09-25) was that
 * the full page be "the same look and features as the chat drawer's Chimmy tab, just full-screen".
 * Two copies of this send path is how one of them quietly stops sending `confirmTokenSpend`, or
 * stops rendering the grounding line, while the other keeps working — so the page renders this
 * exact component and every drawer contract below holds on both surfaces.
 *
 * The code is the drawer's, byte for byte, apart from `export` and two optional props that only the
 * page passes (`sport`, `source`). With neither set, the request the drawer sends is unchanged.
 */

export type CommsLeague = {
  id: string
  name: string
  platform: string
  /**
   * The id the SOURCE PLATFORM knows this league by -- never `id`, which is an
   * AllFantasy uuid and resolves nowhere off-site. Null when we never recorded
   * one, which is why the hand-off has an in-app fallback.
   */
  platformLeagueId: string | null
  /** League.sport: Yahoo runs each sport on its own site. */
  sport?: string | null
  /**
   * Commissioner of THIS league. Carries the `@global` affordance: a broadcast
   * can only target leagues you actually run, and `/api/chat/global-broadcast`
   * re-checks it server-side — this field decides whether the option is offered
   * at all, never whether it is allowed.
   */
  isCommissioner?: boolean
  /** Shown in the `@global` league picker so a broadcast names its audience size. */
  teamCount?: number
  hub?: {
    id: string
    name: string
    members: Array<{ id: string; name: string; platform: string }>
  }
}

/**
 * The only phrasing allowed when Chimmy suggests a roster change.
 *
 * AllFantasy holds no write access to any platform, so an imperative like "Set
 * lineup" would promise something the product cannot do. Centralised so the
 * pattern cannot drift per answer.
 */
function platformHandoff(platform: string, language: string | null | undefined): string {
  const name = { sleeper: 'Sleeper', espn: 'ESPN', yahoo: 'Yahoo' }[platform.toLowerCase()] ?? null
  return messagesFor(chimmyTabMessages, language).reviewIn(name)
}

/** An answer that tells you to change your roster, in either language Chimmy answers in. */
const RECOMMENDS_ROSTER =
  /\b(start|sit|flex|bench|lineup|claim|drop|add|alinea|alinear|alineaci[oó]n|titular|banca|reclam[ao]r?|suelta|soltar|a[ñn]ade|a[ñn]adir)\b/i

/**
 * Where the hand-off actually points.
 *
 * WARNING: SLEEPER DEEP LINKS TAKE `platformLeagueId`, NOT `id`. `id` is the
 * AllFantasy uuid, so sleeper.com/leagues/<uuid> is a 404 -- a hand-off that
 * looked live and dead-ended every manager who followed it. Where we hold no
 * platform id we send the user back into the app rather than emit a URL that
 * cannot resolve. ESPN and Yahoo take no id here; those are league-picker
 * landings and are unchanged.
 */
function platformHandoffHref(league: CommsLeague): string {
  const inApp = `/core?league=${encodeURIComponent(league.id)}`
  switch (league.platform.toLowerCase()) {
    case 'sleeper':
      return league.platformLeagueId
        ? `https://sleeper.com/leagues/${encodeURIComponent(league.platformLeagueId)}`
        : inApp
    case 'espn':
      return 'https://fantasy.espn.com/football/league'
    case 'yahoo':
      return `${new URL(yahooSiteFor(league.sport)).origin}/`
    default:
      return inApp
  }
}

type ChatTurn = {
  analysisPreview?: DeepAnalysisPreview | null
  id: string
  role: 'you' | 'chimmy'
  imagePreview?: string | null
  imageName?: string
  /** A picture went out with this question and no saved copy came back (`ChimmyPictureNotSaved`). */
  imageNotSaved?: boolean
  text: string
  /** League-tab answers are public and must say so. */
  isPublic?: boolean
  /** Rendered under an answer that recommends a roster change. */
  handoff?: { label: string; href: string } | null
  /** Charged tokens, shown alongside the answer rather than hidden. */
  cost?: number | null
  /**
   * What the answer was grounded on, straight from the route's `meta`. Rendered
   * so an ungrounded answer LOOKS ungrounded — otherwise the only way to notice
   * Chimmy cannot see your league is to already know the roster and spot that
   * the answer is wrong.
   */
  grounding?: ChimmyGrounding | null
  connectedScope?: Array<{ leagueId: string; leagueName: string; rosterStatus: 'available' | 'unavailable'; playerCount: number }> | null
  /** Players the answer named, with headshots. */
  players?: ChimmyPlayerCard[] | null
  /**
   * Confidence, freshness, what was read and what was missing — assembled from
   * `meta` + `contract` by `readEvidence`. See ChimmyEvidence.tsx for why this
   * arrives with every answer and used to be discarded.
   */
  evidence?: ChimmyEvidence | null
  bracketEvidence?: BracketEvidence | null
  /** A trade, add/drop or start/sit before/after, computed from the league's rosters. Only a resolved one arrives. */
  scenario?: ReadyChimmyScenario | null
  /** Advice this answer put on file — renders "Did it / Not doing it", and keeps the vote. */
  advice?: ChimmyAdviceRef | null
  /** The answer mode the SERVER says shaped this answer; absent when it did not say. */
  mode?: CoreAnswerMode | null
  /** On a "which league?" refusal: the leagues offered, as buttons that re-ask the question there. */
  choices?: Array<{ leagueId: string; leagueName: string }> | null
  /** The question that refusal answered, so a picked league can re-ask it. */
  retryQuestion?: string | null
  /** Brought in from another scope's conversation when the scope changed. */
  carried?: boolean
  /** What to ask next, from the server. Tapping fills the composer; it never sends. */
  portfolio?: PortfolioEvidence | null
  portfolioState?: import("@/lib/chimmy/portfolio/types").PortfolioState | null
  followUps?: string[] | null
  /** What this answer did to the plan's included answers, when the caller's plan includes Chimmy. */
  plan?: ChimmyPlanAllowanceView | null
  /**
   * Set only on a delivered answer — never on a refusal, a carried turn or an error — and it is
   * what makes the thumbs render. Unique, because turn ids repeat across scopes and sessions.
   */
  answerId?: string | null
  /** The tools the answer used, from the route's `meta.toolsUsed`. What a rating is about. */
  tools?: string[] | null
  /** The thumbs the user gave this answer, kept so reopening the drawer shows it. */
  rating?: ChimmyFeedbackValue | null
  /**
   * "Start Kyren over Pollard" / "send Chase for Jefferson": the confirm cards from `meta.actionCards`.
   * A card changes nothing until the user taps Confirm on it; see lib/chimmy/actions/confirmAction.ts.
   */
  actionCards?: ChimmyActionCardData[] | null
  /** "Play some hype music": a music card from `meta.musicCard`. It plays only when the user taps it. */
  musicCard?: MusicCard | null
  /** The engine's call — HOLD / BID / START … — from `meta`, never from the text. See answerPolish.ts. */
  verdict?: ChimmyVerdict | null
  /** The structured `get_faab_bid_plan` result, rendered as a card. */
  faabPlan?: ChimmyFaabCard | null
  /** A Fun-mode GIF from `meta.gif`; re-read at render by `readChimmyGif`. */
  gif?: unknown
  /**
   * `<tool>:<leagueId>` for each whole-league computation the answer ran. Kept on the turn (and so in
   * sessionStorage) so an earlier answer can be marked "Newer answer below" by a later one.
   */
  answerKeys?: string[] | null
  /** AF Pro tools a free answer needed and was refused — the "Get AF Pro" button. Re-read at render. */
  proUpsell?: string[] | null
  /** The answer quoted the user's earlier chats (`recall_past_chats`) — the "From your past chats" chip. */
  recalledPastChats?: boolean | null
}

function scenarioFollowUps(scenario: ReadyChimmyScenario | null): string[] | null {
  if (!scenario || scenario.kind === 'waiver' || scenario.kind === 'start_sit') return null
  const offer = 'Should I trade ' + scenario.give.map(p => p.name).join(', ') + ' for ' + scenario.get.map(p => p.name).join(', ') + '?'
  return [offer + ' Explain a counter that protects my starting lineup.', 'Should I accept my pending trade offers? Compare them against my roster and scoring.', offer + ' Explain future pick value and positional depth.']
}

/** How many earlier turns follow the user into another scope. */
const CARRIED_TURNS = 6

/**
 * Turns as they travel into another scope's thread: the words only. Hand-offs, scenarios, advice
 * buttons and refusal choices belong to the scope they were answered in, and a "set lineup on
 * Sleeper" link carried into a different league would point at the wrong roster.
 */
function carryable(turns: ChatTurn[], fromThread: string): ChatTurn[] {
  return turns.slice(-CARRIED_TURNS).map((t) => ({
    // Tagged with the thread it came from: two scopes both have a `you-2`.
    id: t.id.startsWith('carried:') ? t.id : `carried:${fromThread}:${t.id}`,
    role: t.role,
    text: t.text,
    portfolioState: readPortfolioState(t.portfolio?.state ?? t.portfolioState),
    ...(t.imageNotSaved ? { imageNotSaved: true } : {}),
    carried: true,
  }))
}

type ChimmyGrounding =
  | { grounded: true; leagueId?: string | null; leagueName?: string | null; lastSyncedAt?: string | null }
  | { grounded: false; reason?: string; message?: string }

/**
 * A player the answer named. `imageUrl` is null whenever no headshot could be
 * derived — rendered as initials, never as a placeholder image, so a missing
 * face never reads as a real one.
 */
type ChimmyPlayerCard = {
  playerId: string
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
  isStarter: boolean
}

/**
 * Turn an API error CODE into something a person can act on.
 *
 * ⚠ THE RAW CODE WAS BEING RENDERED TO USERS. A non-admin account asking a
 * perfectly ordinary question ("what games are on tonight in NFL?") saw
 * "VERIFICATION_REQUIRED Nothing was charged." — an internal identifier, in red,
 * with no hint that the fix is to verify an email and no way to get there. Every
 * other consumer of this error in the app routes to /verify; the chat drawer
 * alone printed the constant.
 *
 * ⚠ AND IT LOOKS LIKE A CRASH RATHER THAN A DOOR. That matters more than the
 * wording: an unverified user cannot use Chimmy AT ALL, and the message gave
 * them no reason to think verifying would change that. This repo has already
 * lost a funnel to exactly this shape — a requireVerifiedUser handler behind a
 * surface that never explained itself.
 */
const CHIMMY_ERROR_COPY: Record<string, string> = {
  VERIFICATION_REQUIRED:
    'Verify your email to use Chimmy — open Settings, or go to /verify. Your question was not sent.',
  AGE_REQUIRED: 'Confirm your date of birth in Settings to use Chimmy. Your question was not sent.',
  PROFILE_REQUIRED: 'Finish setting up your profile to use Chimmy. Your question was not sent.',
  insufficient_token_balance:
    'You are out of tokens, so this answer was not bought. Top up and ask again.',
  token_confirmation_required: 'Confirm the token spend and ask again.',
  ai_spend_disabled: "Chimmy's answers are switched off right now. Nothing was attempted.",
}

function describeChimmyError(code: unknown): string {
  if (typeof code !== 'string' || !code) return 'Chimmy could not answer that.'
  const known = CHIMMY_ERROR_COPY[code]
  if (known) return known
  /*
   * An UNKNOWN code is still not something to show raw. SCREAMING_SNAKE and
   * lower_snake identifiers are internal by definition — if one reaches here it
   * is a gap in the map above, and the reader should get a sentence rather than
   * a constant while that gap is closed.
   */
  if (/^[A-Z][A-Z0-9_]*$/.test(code) || /^[a-z][a-z0-9_]*$/.test(code)) {
    return 'Chimmy could not answer that.'
  }
  return code
}

/**
 * What went wrong, in words, and whether sending the same question again could fix it.
 *
 * 🛑 "Chimmy could not answer that." IN RED, AND NOTHING ELSE, WAS THE WHOLE FAILURE UI (live test
 * 2026-09-25: a question left the drawer, 90 seconds later that line appeared, with the question
 * printed in the transcript AND back in the box). It said nothing about why and offered no way on.
 * A gate (verify, age, tokens) keeps its own sentence and gets no retry — asking again cannot pass
 * it. A dropped connection, a timeout, a rate limit or a server fault can clear on its own, so those
 * say which one it was and offer Try again.
 *
 * ⚠ NONE OF THESE SAYS WHETHER TOKENS WERE SPENT. The route can fail after the spend (see the note
 * on the error line below), so "nothing was charged" is a promise a 500 cannot keep.
 */
export function describeChimmyFailure(status: number | null, code: unknown): { message: string; retryable: boolean } {
  if (typeof code === 'string' && CHIMMY_ERROR_COPY[code]) return { message: CHIMMY_ERROR_COPY[code], retryable: false }
  if (status === null) return { message: 'Could not reach Chimmy. Check your connection.', retryable: true }
  if (status === 408 || status === 504 || status === 524) return { message: 'Chimmy took too long on that one.', retryable: true }
  if (status === 429) return { message: 'Too many questions at once. Give it a few seconds.', retryable: true }
  if (status >= 500) return { message: 'Chimmy hit a snag on our side.', retryable: true }
  return { message: describeChimmyError(code), retryable: false }
}

/** A failed ask, carrying whether a retry is worth offering and what the route answered. */
class ChimmyAskError extends Error {
  readonly retryable: boolean
  readonly status: number | null
  /** The route's own code, when it sent one — VERIFICATION_REQUIRED opens the verify card. */
  readonly code: string | null
  constructor(failure: { message: string; retryable: boolean }, status: number | null = null, code: unknown = null) {
    super(failure.message)
    this.retryable = failure.retryable
    this.status = status
    this.code = typeof code === 'string' && code ? code : null
  }
}

function playerInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

function PlayerChips({ players }: { players: ChimmyPlayerCard[] }) {
  return (
    <div className="af-cm-players">
      {players.map((p) => (
        <span key={p.playerId} className="af-cm-player" data-starter={p.isStarter}>
          {p.imageUrl ? (
            /*
             * A broken CDN URL must degrade to initials rather than a broken-image
             * glyph, so the element removes itself and reveals the fallback beneath.
             */
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="af-cm-playerimg"
              src={p.imageUrl}
              alt=""
              loading="lazy"
              onError={(e) => {
                e.currentTarget.style.display = 'none'
              }}
            />
          ) : null}
          <span className="af-cm-playerfallback" aria-hidden>
            {playerInitials(p.name)}
          </span>
          <span className="af-cm-playermeta">
            <span className="af-cm-playername">{p.name}</span>
            {p.position || p.team ? (
              <span className="af-cm-playerpos">
                {[p.position, p.team].filter(Boolean).join(' · ')}
              </span>
            ) : null}
          </span>
        </span>
      ))}
    </div>
  )
}

/**
 * The response envelope, as far as this drawer reads it.
 *
 * ⚠ `contract` IS A SIBLING OF `meta`, NOT A FIELD INSIDE IT. The route returns
 * `{ response, sessionId, contract, meta }` — the confidence block with the
 * rationale and the missing-inputs list lives on `contract.confidence`, while
 * the percentage, the sources and the freshness live on `meta`. Reading only
 * one of the two gets you half an evidence block and no way to tell that is
 * what happened.
 */
type ChimmyEnvelope = {
  analysisPreview?: unknown
  response?: string
  error?: string
  /** Machine-readable reason. `error` is a sentence; this is the map key. */
  code?: string
  preview?: { ruleCode?: string }
  /**
   * On a 409 consent request or a 402 out-of-tokens refusal: the caller's Chimmy allowance when
   * their plan includes Chimmy (used up, or they would not be paying). Validated by
   * `readPlanAllowanceView`; it decides whether the out-of-answers card offers AF Pro.
   */
  planAllowance?: unknown
  /** `choices` rides a 412 "which league?" — the caller's own leagues, from the route's lookup. */
  details?: { message?: string; choices?: Array<{ leagueId?: unknown; leagueName?: unknown }> }
  contract?: {
    confidence?: {
      level?: 'high' | 'medium' | 'low'
      rationale?: string
      freshness?: 'fresh' | 'partial' | 'stale' | 'unknown'
      basedOn?: string[]
      missing?: string[]
      leagueContext?: 'available' | 'partial' | 'missing'
    }
  }
  meta?: {
    leagueGrounding?: ChimmyGrounding
    connectedFranchise?: Array<{ leagueId: string; leagueName: string; rosterStatus: 'available' | 'unavailable'; playerCount: number }>
    players?: ChimmyPlayerCard[]
    /** Validated by `readReadyScenario` before anything renders it. */
    screenshotAttachment?: { url: string; name: string } | null
    scenario?: unknown
    /** A Fun-mode GIF; validated by `readChimmyGif` before it renders. */
    gif?: unknown
    /** Set only when the route recorded this answer's advice. */
    advice?: { key?: unknown; type?: unknown; playerName?: unknown }
    /** The assistant mode that shaped the answer, when the route says so. */
    mode?: unknown
    /** Answered without spending anything — do not print a price on it. */
    free?: boolean
    /**
     * What the server ACTUALLY charged. Present only on the path that
     * spends; the deterministic, usage and off-topic paths never set it.
     */
    tokenSpend?: { tokenCost?: number }
    confidencePct?: number
    dataSources?: string[]
    bracketEvidence?: unknown
    sourceLinks?: { label: string; href: string }[]
    staleness?: { staleMinutes?: number | null; warning?: unknown }
    syncFreshness?: { sportsDigest?: { overallLastSyncedAt?: string | null } }
    /** Validated by `readFollowUps` before anything renders it. */
    portfolio?: unknown
    followUps?: unknown
    /** The tools a tool-loop answer used, in order. Validated by `readToolsUsed`. */
    toolsUsed?: unknown
    /** Validated by `readPlanAllowanceView` before anything renders it. */
    planAllowance?: unknown
  }
}

/**
 * Fold the envelope down to what the evidence block renders.
 *
 * ⚠ EVERY FIELD IS OPTIONAL BECAUSE FIVE PATHS IN THAT ROUTE ANSWER WITHOUT A
 * CONTRACT. The deterministic answer sends `confidencePct: 100` and a one-entry
 * `dataSources` and nothing else; the off-topic deflection sends `0`; the tool
 * loop sends its tool names as the sources. All of those are real answers with
 * real evidence, and a parser that insisted on the full PECR shape would render
 * nothing under any of them — which is exactly the state this change exists to
 * end. Missing means missing, never zero.
 */
function readEvidence(payload: ChimmyEnvelope): ChimmyEvidence | null {
  const meta = payload.meta
  const confidence = payload.contract?.confidence
  if (!meta && !confidence) return null

  return {
    confidencePct: typeof meta?.confidencePct === 'number' ? meta.confidencePct : null,
    level: confidence?.level ?? null,
    rationale: confidence?.rationale ?? null,
    freshness: confidence?.freshness ?? null,
    leagueContext: confidence?.leagueContext ?? null,
    basedOn: confidence?.basedOn ?? [],
    missing: confidence?.missing ?? [],
    dataSources: meta?.dataSources ?? [],
    sourceLinks: meta?.sourceLinks ?? [],
    syncedAt: meta?.syncFreshness?.sportsDigest?.overallLastSyncedAt ?? null,
    staleMinutes: meta?.staleness?.staleMinutes ?? null,
  }
}

/**
 * The advice an answer put on file, or null. Only an `add` with a key and a name is kept — a
 * half-shaped object would render a button that sends an unusable vote.
 */
/** The tool names an answer reports, or an empty list. Anything that is not a short name is dropped. */
export function readToolsUsed(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((t): t is string => typeof t === 'string' && /^[\w.:-]{1,64}$/.test(t)).slice(0, 12)
}

function newAnswerId(): string {
  const c = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: { randomUUID?: () => string } }).crypto : undefined
  if (c?.randomUUID) return c.randomUUID()
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * A transcript turn's id — its React key, and what a later update (rating, vote, attached image)
 * finds the turn by.
 *
 * 🛑 IT WAS `you-${t.length}`, AND THE THREAD IS CAPPED AT 80 (`useScopedConversation`). Past the
 * cap the length stops growing, so every new question was `you-80` and every answer `chimmy-80` —
 * the same key as the previous exchange still on screen. The server hands back up to 80 turns on
 * open, so a regular user's thread starts AT the cap. React's own warning for duplicate keys is that
 * children "may be duplicated and/or omitted", and the report was exactly that: the question
 * appeared twice (owner, 2026-09-25).
 */
function newTurnId(role: 'you' | 'chimmy'): string {
  return `${role}-${newAnswerId()}`
}

export function readAdvice(payload: ChimmyEnvelope): ChimmyAdviceRef | null {
  const a = payload.meta?.advice
  if (!a || a.type !== 'add') return null
  const key = typeof a.key === 'string' ? a.key.trim() : ''
  const playerName = typeof a.playerName === 'string' ? a.playerName.trim() : ''
  if (!key || key.length > MAX_ADVICE_KEY_LENGTH || !playerName) return null
  return { key, type: 'add', playerName, vote: null }
}

// ── Chimmy panel ───────────────────────────────────────────────────────

export function ChimmyPanel({
  leagues,
  scopeId,
  onScope,
  tokenCost,
  publicMode,
  homeSignals,
  pageSurface,
  initialDraft,
  initialDraftScopeId,
  draftRequestKey = 0,
  userId,
  planAllowance = null,
  sport = null,
  linkContext = null,
  source = null,
}: {
  leagues: CommsLeague[]
  scopeId: string | null
  onScope: (id: string | null) => void
  tokenCost: number | null
  /** Included Chimmy answers left today, when the plan includes Chimmy. See CommsDrawerProps. */
  planAllowance?: ChimmyPlanAllowanceView | null
  /** League tab: answers are visible to the whole league and say so. */
  publicMode: boolean
  /** Ids+counts the /core home is showing — see lib/core-app/homeSignals.ts. */
  homeSignals: string | null
  pageSurface: CoreSurfaceKey | null
  /** A question a screen asked us to seed. Never auto-sent. */
  initialDraft?: string | null
  /** Apply a screen's question only after its explicit league scope is selected. */
  initialDraftScopeId?: string | null
  draftRequestKey?: number
  /** Keys the saved conversation, so one account's chat never loads for another. */
  userId?: string
  /**
   * The sport a page was opened for (`/chimmy/chat?sport=NBA`, e.g. from the player-compare view).
   * Sent ONLY while no league is in scope: the route lets a league's own sport outrank this field,
   * and a sport left over from a link has no business steering a question about a league the user
   * has since picked. The drawer never sets it.
   */
  sport?: string | null
  /**
   * What an "Ask Chimmy" button said its question is about, on the full page only. The page stops
   * passing it once the user moves to another league (`linkContextApplies`). The drawer never sets it.
   */
  linkContext?: ChimmyLinkContext | null
  /**
   * Which surface asked, in the question row's own vocabulary (`questionEntry`) — so a thumbs-down
   * joins the question it is about. The drawer names its /core screen through `pageSurface` and
   * never sets this; `/chimmy/chat` sends `messages_ai`, the name that page has always recorded.
   */
  source?: string | null
}) {
  /*
   * Kept per scope in sessionStorage, so closing the bubble does not throw the
   * conversation away.
   *
   * ⚠ A PUBLIC LEAGUE ANSWER AND A PRIVATE CHAT ABOUT THE SAME LEAGUE ARE
   * DIFFERENT CONVERSATIONS. Keyed on the league alone, a private thread
   * would reappear under the league tab's public mode — rendered as though
   * the whole league could see it. The `public:` prefix keeps them apart.
   */
  const threadKey = useCallback(
    (id: string | null) => `${publicMode ? 'public:' : ''}${id ?? 'global'}`,
    [publicMode],
  )
  const { turns, draft, setTurns, setDraft, carryInto, historyFailed, retryHistory, ready: conversationReady } = useScopedConversation<ChatTurn>(
    userId,
    threadKey(scopeId),
  )
  /*
   * The plan's included answers, as last reported: from the page on open, then from every answer's
   * meta — so "37 of 100 left" moves as the user asks, without another request to find out.
   */
  const [planStatus, setPlanStatus] = useState<ChimmyPlanAllowanceView | null>(planAllowance)

  /*
   * 🛑 SWITCHING SCOPE STARTED A CONVERSATION FROM NOTHING. Threads are kept per scope, so moving to a
   * league and asking "is he worth trading for there?" sent none of the earlier turns, and "he" meant
   * nothing (user report, 2026-09-16: "even after opening the league, Chimmy was lost"). The last few
   * turns now come along — into an empty thread only, unless `appendLast` asks for more.
   */
  const moveToScope = useCallback(
    (nextId: string | null, from: ChatTurn[] = turns, appendLast = 0) => {
      if (nextId === scopeId) return
      carryInto(threadKey(nextId), carryable(from, threadKey(scopeId)), appendLast)
      onScope(nextId)
    },
    [carryInto, onScope, scopeId, threadKey, turns],
  )

  /*
   * A question asked from "All leagues" that Chimmy answered about ONE of the user's leagues moves the
   * conversation there, so the follow-up is scoped too. Applied in an effect, after the answer is in
   * `turns`: the question and its answer join that league's thread, then the scope follows.
   */
  const [pendingAdopt, setPendingAdopt] = useState<string | null>(null)
  useEffect(() => {
    if (!pendingAdopt) return
    setPendingAdopt(null)
    if (scopeId !== null || !leagues.some((l) => l.id === pendingAdopt)) return
    moveToScope(pendingAdopt, turns, 2)
  }, [pendingAdopt, scopeId, leagues, moveToScope, turns])

  /* A "which league?" choice re-asks the question once its league is in scope. */
  const pendingResend = useRef<{ scope: string; question: string } | null>(null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /*
   * The question behind a failure that a retry could fix. Tied to the message it was raised with, so
   * any later error (a screenshot too large, a declined spend) hides Try again rather than offering to
   * resend under a sentence about something else.
   */
  const [retryAsk, setRetryAsk] = useState<{ message: string; question: string } | null>(null)
  /* The last question in this scope came back without an answer: an empty thread is not "Nothing asked yet." */
  const [unanswered, setUnanswered] = useState(false)
  /*
   * ⚠ AN UNVERIFIED ACCOUNT CANNOT USE CHIMMY AT ALL, AND THIS WAS A SENTENCE. "Verify your email to
   * use Chimmy — open Settings, or go to /verify" sent the person somewhere else at the moment they
   * had a question. The same card /import uses (2026-10-11) sends the link here and, once confirmed,
   * asks the question they typed. Measured that day: email-and-password sign-ups confirm 33 of 71,
   * and people confirm in the first session or not at all.
   */
  const [verifyAsk, setVerifyAsk] = useState<{ question: string } | null>(null)
  /* Out of tokens: a card with ways to keep going, not an error line. See lib/chimmy/outOfAnswers.ts. */
  const [outOfAnswers, setOutOfAnswers] = useState<OutOfAnswers | null>(null)
  /* Fast or Deep, per user. Sent with every question; see ChimmyAnswerMode.tsx. */
  const [answerMode, setAnswerMode] = useChimmyAnswerMode(userId)
  /* Fun mode: emojis and personality, per user. Sent as tone=fun; see ChimmyFunMode.tsx. */
  const [funMode, setFunMode] = useChimmyFunMode(userId)
  const endRef = useRef<HTMLDivElement | null>(null)
  const [screenshot, setScreenshot] = useState<File | null>(null)
  const screenshotRef = useRef<HTMLInputElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const m = messagesFor(chimmyTabMessages, language)
  const onlyYou = messagesFor(chatWindowMessages, language).onlyYou
  const [answerOptionsOpen, setAnswerOptionsOpen] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  /*
   * The league/DM composer's emoji picker, reused as is (ChatComposer.insertChar): the emoji goes in
   * at the cursor, replacing any selection, and the caret lands after it. Emoji is just text to the
   * route, so nothing about the request changes.
   */
  const insertEmoji = useCallback(
    (char: string) => {
      const box = inputRef.current
      setDraft((prev) => {
        const start = box?.selectionStart ?? prev.length
        const end = box?.selectionEnd ?? prev.length
        const pos = start + char.length
        if (box) {
          queueMicrotask(() => {
            box.setSelectionRange(pos, pos)
            box.focus()
          })
        }
        return prev.slice(0, start) + char + prev.slice(end)
      })
    },
    [setDraft],
  )
  const analysisRequestRef = useRef<{ turnId: string; form: FormData; question: string } | null>(null)
  const retryRequestRef = useRef<{key:string;file:File|null;form:FormData}|null>(null)
  const [pendingImagePreview, setPendingImagePreview] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    setPendingImagePreview(null)
    if (screenshot) void readScreenshotPreview(screenshot).then(preview => { if (!cancelled) setPendingImagePreview(preview) })
    return () => { cancelled = true }
  }, [screenshot])
  const activeScope = useRef(scopeId)
  activeScope.current = scopeId

  /* An attachment belongs to the scope it was picked in; switching scope drops it. */
  useEffect(() => {
    setScreenshot(null)
    setError(null)
    setOutOfAnswers(null)
    setUnanswered(false)
    if (screenshotRef.current) screenshotRef.current.value = ''
  }, [scopeId])

  const scope = useMemo(
    () => leagues.find((l) => l.id === scopeId) ?? null,
    [leagues, scopeId],
  )
  const connectedMembers = scope?.hub?.members ?? []
  const [includedLeagueIds, setIncludedLeagueIds] = useState<string[]>([])
  useEffect(() => {
    setIncludedLeagueIds(connectedMembers.map((member) => member.id))
  }, [scope?.hub?.id])

  useEffect(() => {
    /* Nothing to scroll to on an empty thread — scrolling there jumped the empty state. */
    if (turns.length || busy) endRef.current?.scrollIntoView({ block: 'end' })
  }, [turns.length, busy])

  /*
   * A later open with a different question re-seeds the box, but never over
   * something the user has already started typing — overwriting a half-written
   * message to insert our own is the one way this could cost someone anything.
   */
  const appliedDraftRequest = useRef<string | null>(null)
  const [pendingScreenQuestion, setPendingScreenQuestion] = useState<{scopeKey:string;userId?:string;text:string}|null>(null)
  useEffect(() => {
    if (!initialDraft) { setPendingScreenQuestion(null); return }
    if (!conversationReady) return
    if (initialDraftScopeId !== undefined && initialDraftScopeId !== scopeId) return
    const request = JSON.stringify([userId, threadKey(scopeId), draftRequestKey, initialDraftScopeId, initialDraft])
    if (appliedDraftRequest.current === request) return
    appliedDraftRequest.current = request
    if (draft.trim() && draft !== initialDraft) setPendingScreenQuestion({scopeKey:threadKey(scopeId),userId,text:initialDraft})
    else { setPendingScreenQuestion(null); setDraft(initialDraft) }
  }, [initialDraft, initialDraftScopeId, draftRequestKey, scopeId, userId, conversationReady, draft, setDraft, threadKey])

  const send = useCallback(
    async (text: string, options?: { unlock?: { turnId: string; form: FormData }; summaryOnly?: boolean }) => {
      const question = text.trim()
      const selectedMode = options?.summaryOnly ? 'fast_take' : answerMode
      const unlocking = options?.unlock
      /*
       * Captured once: the retry after a consent prompt must send the same file.
       * ⚠ An unlock's picture left the box with the question and travels in the offer's own form. Read
       * from the box it was missing, so a picture sent with no words looked like an empty question and
       * the unlock button did nothing. It also goes back in the box if the unlock fails.
       */
      const sentPicture = unlocking?.form.get('image')
      const attached = unlocking ? (sentPicture instanceof File ? sentPicture : null) : screenshot
      const requestKey = JSON.stringify([question,scopeId,selectedMode,funMode,publicMode,source,sport,linkContext])
      const retained = retryRequestRef.current
      const retryForm = unlocking?.form ?? (retained?.key === requestKey && retained.file === attached ? retained.form : null)
      const requestId = String(retryForm?.get('requestId') ?? crypto.randomUUID())
      if ((!question && !attached) || busy) return
      if (!unlocking) analysisRequestRef.current = null
      setDraft('')
      setError(null)
      setOutOfAnswers(null)
      setUnanswered(false)
      setBusy(true)
      setScreenshot(null)
      const imagePreview = attached && !unlocking ? await readScreenshotPreview(attached) : null
      if (activeScope.current !== scopeId) { setBusy(false); return }
      if (screenshotRef.current) screenshotRef.current.value = ''
      if (!unlocking) setTurns((t) => [
        ...t,
        { id: newTurnId('you'), role: 'you', text: question || `Screenshot: ${attached?.name ?? 'image'}`, imagePreview, imageName: attached?.name },
      ])

      try {
        /*
         * /api/chat/chimmy takes multipart form data, not JSON — see the call in
         * MockDraftSleeperRoomClient, which is the reference implementation. No
         * new route: the repo sits at Vercel's hard 2048-route ceiling and a
         * drawer is not worth one.
         */
        const buildForm = (confirmed: boolean) => {
          if (retryForm) { if (confirmed) retryForm.set('confirmTokenSpend','true'); return retryForm }
          const form = new FormData()
          form.append('requestId', requestId)
          form.append('analysisPreviewVersion', '1')
          form.append('message', question)
          if (confirmed) form.append('confirmTokenSpend', 'true')
          /* The route validates it (validateScreenshotFile); the 5 MB cap is also checked at pick time. */
          if (attached) form.append('image', attached)
          if (scopeId) form.append('leagueId', scopeId)
          const priorPortfolio = [...turns].reverse().map(t => readPortfolioState(readPortfolioEvidence(t.portfolio)?.state ?? t.portfolioState)).find(Boolean)
          if (priorPortfolio) form.append('portfolioState', JSON.stringify(priorPortfolio))
          if (!publicMode && connectedMembers.length > 1) {
            form.append('connectedLeagueIds', JSON.stringify(includedLeagueIds))
          }
          /*
           * What the home is telling this user right now, so the assistant they
           * opened from the brief holds the brief's own facts instead of
           * re-deriving them and disagreeing on the same screen. Ids and counts
           * only; the server resolves names it has already confirmed they hold.
           */
          if (homeSignals) form.append('homeSignals', homeSignals)
          if (pageSurface) form.append('coreSurface', pageSurface)
          /* Page-only context (see the props). Neither is ever set by the drawer. */
          if (source) form.append('source', source)
          if (sport && !scopeId) form.append('sport', sport)
          for (const [key, value] of Object.entries(linkContext ?? {})) {
            if (value !== null) form.append(key, String(value))
          }
          form.append('assistantMode', selectedMode)
          if (funMode) form.append('tone', FUN_MODE_TONE)
          form.append(
            'conversation',
            JSON.stringify(
              turns.slice(-6).map((t) => ({
                role: t.role === 'chimmy' ? 'assistant' : 'user',
                content: t.text.slice(0, 4000),
              })),
            ),
          )
          retryRequestRef.current = {key:requestKey,file:attached,form}
          return form
        }

        /* Only the request itself failing means the connection — a bug further down is not a network error. */
        const post = (confirmed: boolean) =>
          import('@/lib/chimmy/postRequest').then(({ postChimmyRequest }) => postChimmyRequest(buildForm(confirmed))).catch(() => {
            throw new ChimmyAskError(describeChimmyFailure(null, null))
          })
        let res = await post(Boolean(unlocking))
        /*
         * ⚠ READ THE WHOLE ENVELOPE. This used to destructure `response` and
         * `error` alone and drop the rest, so `meta.leagueGrounding` — the only
         * signal saying whether Chimmy could actually see this league — was
         * thrown away before it could be rendered. A grounding bug is invisible
         * from the UI if the UI never looks.
         */
        let payload = (await res.json().catch(() => ({}))) as ChimmyEnvelope

        const showAnalysisPreview = (from: ChimmyEnvelope): boolean => {
          const preview = readDeepAnalysisPreview(from.analysisPreview)
          if (!preview) return false
          const id = unlocking?.turnId ?? newTurnId('chimmy')
          const form = buildForm(false)
          form.set('tokenQuote', preview.quote)
          form.set('analysisUnlock', 'true')
          analysisRequestRef.current = { turnId: id, form, question }
          retryRequestRef.current = null
          setTurns(all => [...all.filter(turn => turn.id !== id), {
            id, role: 'chimmy', text: preview.summary, analysisPreview: preview,
            retryQuestion: question, isPublic: publicMode, cost: null, handoff: null,
          }])
          const plan = readPlanAllowanceView(from.planAllowance)
          if (plan) setPlanStatus(plan)
          setUnanswered(false)
          return true
        }
        if (res.status === 409 && showAnalysisPreview(payload)) return

        /*
         * Out of tokens is not a failure to report, it is a choice to offer: the question goes back
         * into the composer (so buying and re-asking is one click and one send), and the card says
         * how to keep going. The plan comes from the refusal itself when the route sent it, else
         * from what this drawer last knew.
         */
        const outOfTokens = (from: ChimmyEnvelope) => {
          retryRequestRef.current = null
          setTurns((t) => (t.length && t[t.length - 1].role === 'you' ? t.slice(0, -1) : t))
          setDraft(question)
          if (activeScope.current === scopeId) {
            setScreenshot(attached)
            setUnanswered(true)
            setOutOfAnswers(
              describeOutOfAnswers(readPlanAllowanceView(from.planAllowance) ?? planStatus, {
                // Only a build that sells nothing drops the buy offer; an IAP build sells tokens.
                inIosApp: isInIosAppWithoutIapClient(),
                language,
              }),
            )
          }
        }

        /*
         * 🛑 EVERY PAID ANSWER FROM THIS DRAWER WAS REFUSED. `/api/chat/chimmy`
         * returns 409 `token_confirmation_required` unless the request carries
         * `confirmTokenSpend`, and every token rule is seeded with
         * `requiresConfirmation: true` — so the drawer, which never sent the
         * flag and had no way to, answered every paid question with "Confirm the
         * token spend and ask again" and no control to do it.
         *
         * The fix is the app's own consent flow, not a new one: the draft room
         * answers the same 409 by asking through `confirmTokenSpend` (the preview
         * says whether a prompt is even needed) and retrying ONCE with the flag.
         * A decline spends nothing and hands the question back unsent.
         */
        if (res.status === 409 && payload.code === 'token_confirmation_required' && !unlocking) {
          const consent = await confirmTokenSpend(payload.preview?.ruleCode ?? 'ai_chimmy_chat_message')
          if (!consent.preview.canSpend) {
            outOfTokens(payload)
            return
          }
          if (!consent.confirmed) {
            setTurns((t) => (t.length && t[t.length - 1].role === 'you' ? t.slice(0, -1) : t))
            setDraft(question)
            setError('No tokens were spent — your question was not sent.')
            setUnanswered(true)
            return
          }
          res = await post(true)
          payload = (await res.json().catch(() => ({}))) as typeof payload
        }

        if (res.status === 409 && showAnalysisPreview(payload)) return

        if (res.status === 402 && payload.code === 'insufficient_token_balance') {
          outOfTokens(payload)
          return
        }

        if (payload.code !== 'chimmy_request_recovery_pending') {
          retryRequestRef.current = null
          analysisRequestRef.current = null
        }

        if (!res.ok) {
          /*
           * A refusal is a first-class answer, not a crash. The route returns 412
           * when it will not guess about a league it cannot read; `details.message`
           * says which case it was, and it belongs in the transcript where the
           * question was asked rather than in the generic error strip.
           */
          const refusal = payload.details?.message
          if (refusal) {
            /*
             * 🛑 THE LEAGUES A "WHICH LEAGUE?" REFUSAL OFFERED WERE THROWN AWAY, leaving the user to
             * find the picker and ask again. They are buttons now — only leagues this drawer can
             * scope to, so a button always lands somewhere real.
             */
            const offered = (payload.details?.choices ?? [])
              .map((c) => (typeof c?.leagueId === 'string' ? leagues.find((l) => l.id === c.leagueId) : undefined))
              .filter((l): l is CommsLeague => Boolean(l))
              .slice(0, 8)
              .map((l) => ({ leagueId: l.id, leagueName: l.name }))
            setTurns((t) => [
              ...t,
              {
                id: newTurnId('chimmy'),
                role: 'chimmy',
                text: refusal,
                isPublic: publicMode,
                handoff: null,
                cost: null,
                grounding: { grounded: false, reason: 'refused' },
                choices: offered.length ? offered : null,
                retryQuestion: offered.length && question ? question : null,
              },
            ])
            return
          }
          throw new ChimmyAskError(describeChimmyFailure(res.status, payload.code ?? payload.error), res.status, payload.code ?? payload.error)
        }
        // Answered: any verify card from an earlier refusal has done its job.
        setVerifyAsk(null)

        /*
         * Only meaningful when the user actually picked a league. On a GLOBAL
         * question the route reports `no_league_selected`, which is not a
         * grounding failure — rendering it as one would put "could not read your
         * league" under every cross-league answer and teach people to ignore the
         * line that matters.
         */
        const reported = payload.meta?.leagueGrounding ?? null
        /*
         * `league_not_read`: a league was selected but the answer never looked inside it (a stats
         * question, say). It claims nothing about the league, so it shows no line either way.
         */
        const grounding =
          reported &&
          !(reported.grounded === false && (reported.reason === 'no_league_selected' || reported.reason === 'league_not_read'))
            ? reported
            : null

        /*
         * The question's own picture: swapped for its saved copy, or marked as not saved. An answer
         * that kept the picture always says where, so a picture sent and no address back means it is
         * not kept anywhere, and the person is told.
         * ⚠ The question is the last turn that is YOURS, not the last turn. A paid answer's preview
         * sits under it, so its picture used to miss the swap and be gone after a reload.
         */
        const stored = payload.meta?.screenshotAttachment
        const picture: Partial<ChatTurn> | null = stored?.url.startsWith('/api/chat/chimmy?attachment=')
          ? { imagePreview: stored.url, imageName: stored.name }
          : attached
            ? { imageNotSaved: true }
            : null
        if (picture) {
          setTurns(all => {
            const question = all.map(turn => turn.role).lastIndexOf('you')
            return all.map((turn, index) => index === question ? { ...turn, ...picture } : turn)
          })
        }
        analysisRequestRef.current = null
        const answer = payload.response ?? m.noMessage

        /*
         * When the answer reads as a roster recommendation, attach the platform
         * hand-off rather than leaving the user to work out where to act. Never
         * an in-app "Set lineup" — we hold no write access.
         */
        const recommendsRoster = RECOMMENDS_ROSTER.test(answer)
        /*
         * Only ever under a GROUNDED answer. "Go make this change on Sleeper" is
         * the most action-shaped thing the drawer renders, and pointing someone
         * at their real roster on the strength of an answer Chimmy gave without
         * reading that roster is the exact trust failure the grounding work here
         * exists to close.
         */
        const handoff =
          recommendsRoster && scope && grounding?.grounded === true
            ? {
                label: platformHandoff(scope.platform, language),
                href: platformHandoffHref(scope),
              }
            : null

        const answeredPlan = readPlanAllowanceView(payload.meta?.planAllowance)
        const polish = readAnswerPolish(payload.meta)
        setTurns((t) => [
          ...t.filter(turn => turn.id !== unlocking?.turnId),
          {
            id: newTurnId('chimmy'),
            role: 'chimmy',
            text: answer,
            isPublic: publicMode,
            handoff,
            /*
             * ⚠ WAS UNCONDITIONAL — any 200 got the price label, taken from a
             * prop rather than from what happened. FOUR paths in that route
             * answer for free: the off-topic deflection, the deterministic
             * answer, the league-data-usage answer, and the empty-message
             * prompt. All of them were being billed 10 tokens on screen.
             *
             * Now it prints what the server says it spent, or Not charged when
             * the server explicitly marks the answer free. `tokenCost` remains only as the composer's
             * "an answer costs this much" estimate, which is a different claim.
             */
            cost: payload.meta?.tokenSpend?.tokenCost ?? (payload.meta?.free ? 0 : null),
            grounding,
            connectedScope: payload.meta?.connectedFranchise ?? null,
            players: payload.meta?.players ?? null,
            evidence: readEvidence(payload),
            portfolio: readPortfolioEvidence(payload.meta?.portfolio),
            bracketEvidence: readBracketEvidence(payload.meta?.bracketEvidence),
            /*
             * Only a well-formed, resolved scenario is kept. The route never sends anything else,
             * but a card that renders a half-shaped object would print "undefined" into a number
             * cell — a wrong number is worse than no card.
             */
            scenario: readReadyScenario(payload.meta?.scenario),
            advice: readAdvice(payload),
            mode: answeredMode(payload.meta),
            followUps: scenarioFollowUps(readReadyScenario(payload.meta?.scenario)) ?? readFollowUps(payload.meta?.followUps),
            // A free engine summary may report the quota without using it.
            plan: payload.meta?.free && !answeredPlan?.included && !answeredPlan?.released ? null : answeredPlan,
            answerId: newAnswerId(),
            tools: readToolsUsed(payload.meta?.toolsUsed),
            actionCards: readActionCards(payload.meta),
            musicCard: readMusicCard(payload.meta),
            verdict: polish.verdict,
            faabPlan: polish.faabPlan,
            answerKeys: polish.answerKeys.length ? polish.answerKeys : null,
            proUpsell: polish.proUpsell.length ? polish.proUpsell : null,
            recalledPastChats: polish.recalledPastChats || null,
            gif: payload.meta?.gif ?? null,
          },
        ])
        if (answeredPlan) setPlanStatus(answeredPlan)
        // Asked from "All leagues", answered about one of yours: the conversation moves there.
        if (!scopeId && grounding?.grounded === true && typeof grounding.leagueId === 'string') {
          setPendingAdopt(grounding.leagueId)
        }
      } catch (e) {
        /*
         * A failed send hands the question back rather than losing what was typed — and takes it out
         * of the transcript, as the decline and out-of-tokens paths already do. Left in, it printed
         * twice (bubble and box), Try again added a third copy, and the next question sent it to the
         * model as an unanswered turn. Only when the thread still ends on THIS question.
         *
         * 🛑 A SCOPE SWITCH MID-REQUEST USED TO DROP THE ERROR, so the question left the thread and
         * nothing said why. `setTurns` and `setDraft` here belong to the scope the question was asked
         * in, so that thread is still cleaned up; the scope on screen now gets a line naming where the
         * question was asked, but no Try again — that would send it to the wrong league.
         */
        const sameScope = activeScope.current === scopeId
        const shown = question || `Screenshot: ${attached?.name ?? 'image'}`
        setDraft(question)
        setTurns((t) => (t.length && t[t.length - 1].role === 'you' && t[t.length - 1].text === shown ? t.slice(0, -1) : t))
        const asked = e instanceof ChimmyAskError ? e : null
        const failure = asked ?? { message: 'Chimmy hit a snag on that one.', retryable: true }
        if (sameScope) {
          setScreenshot(attached)
          setUnanswered(true)
          if (asked?.code === 'VERIFICATION_REQUIRED') {
            setError(null)
            setRetryAsk(null)
            setVerifyAsk({ question })
          } else {
            setError(failure.message)
            setRetryAsk(failure.retryable ? { message: failure.message, question } : null)
          }
        } else {
          setError(m.failedIn(scope?.name ?? m.allLeagues, chimmyNoteText(failure.message, language)))
        }
        posthog.capture('chimmy_request_failed', {
          status: asked?.status ?? null,
          code: asked?.code ?? null,
          retryable: failure.retryable,
          unexpected: !asked,
          scope: scopeId ? 'league' : 'global',
          scope_changed: !sameScope,
          public_mode: publicMode,
          source: source ?? 'drawer',
        })
      } finally {
        setBusy(false)
      }
    },
    [answerMode, funMode, busy, connectedMembers.length, homeSignals, includedLeagueIds, leagues, pageSurface, planStatus, publicMode, scope, scopeId, turns, screenshot, setDraft, setTurns, source, sport, linkContext, language, m],
  )

  /** Opens the paid answer on offer, with the request it was quoted for. False when there is no offer. */
  const unlockOffer = (): boolean => {
    const pending = analysisRequestRef.current
    if (!pending) return false
    void send(pending.question, { unlock: { turnId: pending.turnId, form: pending.form } })
    return true
  }

  useEffect(() => {
    const pending = pendingResend.current
    if (!pending || pending.scope !== scopeId || busy) return
    pendingResend.current = null
    void send(pending.question)
  }, [scopeId, busy, send])

  /** Re-ask a refused question in the league the user picked, carrying what came before it. */
  const askIn = useCallback(
    (leagueId: string, question: string, refusalId: string) => {
      const at = turns.findIndex((t) => t.id === refusalId)
      // Everything before the refused question: the question itself is sent again, not carried.
      const before = at > 0 ? turns.slice(0, at - 1) : []
      pendingResend.current = { scope: leagueId, question }
      if (leagueId === scopeId) {
        pendingResend.current = null
        void send(question)
        return
      }
      moveToScope(leagueId, before)
    },
    [turns, scopeId, send, moveToScope],
  )

  /*
   * Lead with what Chimmy now COMPUTES from the league — the best lineup, the season simulation,
   * this week's win probability — rather than questions any chatbot would take.
   */
  const quickPrompts = scope
    ? ['Set my best lineup for this week', 'How does my matchup look?']
    : ['Which league needs me most?', 'What locks first today?']

  /* Follow-up chips render under the newest answer only; older ones would be stale suggestions. */
  const lastChimmyId = [...turns].reverse().find((t) => t.role === 'chimmy')?.id ?? null

  /*
   * "Newer answer below": an answer a LATER one re-ran the same whole-league computation for (the bid
   * plan, the best lineup, the playoff outlook) in the same league. From the stored `answerKeys` only —
   * a correction in the prose ("I owe you a correction") marks nothing unless the tool actually ran.
   */
  const newerById = useMemo(() => newerAnswers(turns), [turns])
  const panelRef = useRef<HTMLDivElement | null>(null)
  const jumpToTurn = useCallback((id: string) => {
    const nodes = panelRef.current?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? []
    const target = Array.from(nodes).find((n) => n.dataset.turnId === id)
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  return (
    <div className="af-cm-panel" data-chimmy="true" ref={panelRef}>
      {/* Scope selector. The current scope is always visible, by contract. */}
      <div className="af-cm-scope">
        {/*
          A searchable picker, not chips. The chips showed the first six leagues
          and silently dropped the rest — on a 60-league account, most leagues
          could not be scoped to from here at all.

          "Open full-page analysis" was a row of its own above this (2026-11-05: Chimmy had five bands
          before you could type); it is an icon beside the league now, same link, same words as its name.
        */}
        <div className="af-cm-scope-row">
          <LeagueScopePicker leagues={leagues} value={scopeId} onChange={(id) => moveToScope(id)} allowGlobal />
          {source !== 'messages_ai' ? (
            <Link
              className="af-cm-expand af-cm-expand-icon"
              href={'/chimmy/chat' + (scopeId ? '?leagueId=' + encodeURIComponent(scopeId) : '')}
              aria-label={t('Open full-page analysis')}
              title={t('Open full-page analysis')}
            >
              <ArrowUpRight size={18} aria-hidden />
            </Link>
          ) : null}
        </div>
        {/*
          * ⚠ "ONLY" WAS A PROMISE THE SYSTEM DELIBERATELY DOES NOT KEEP. Scoped
          * to KBFL and asked "who can I pick up in the zombie league?", Chimmy
          * answers about Beta 1 Zombie League — `find_league_by_name` rebinds
          * the scope after verifying membership, which is the RIGHT call: a
          * league named in the question is a clearer signal than a chip left
          * selected from earlier. The behaviour is correct and the copy was
          * wrong, so the copy moved. It now also teaches the override, which
          * the "All leagues" line beside it already advertised.
          */}
        <details className="af-cm-disclosure af-cm-chimmy-options" open={answerOptionsOpen} onToggle={(event) => setAnswerOptionsOpen(event.currentTarget.open)}>
          <summary>
            {t('Answer options')}
            <span>{t(answerMode === 'fast_take' ? 'Summary' : 'Deep')}</span>
          </summary>
          <div className="af-cm-option-body">
            <p className="af-cm-option-note">
              {scope
                  ? t('Answers default to {league}. Name another league in your question to ask about it.').replace('{league}', scope.name)
                  : t('Ask about a league by name, or pick it above.')}
            </p>
            {!publicMode && connectedMembers.length > 1 ? (
              <fieldset className="af-cm-franchise-scope">
                <legend>{scope?.hub?.name ?? t('Connected franchise')} · {t('Rosters')}</legend>
                <p>{t('Choose which connected rosters Chimmy may use for this answer.')}</p>
                <div>
                  {connectedMembers.map((member) => {
                    const checked = includedLeagueIds.includes(member.id)
                    return (
                      <label key={member.id}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy || (checked && includedLeagueIds.length === 1)}
                          onChange={() => setIncludedLeagueIds((ids) => checked ? ids.filter((id) => id !== member.id) : [...ids, member.id])}
                        />
                        <span>{member.name}</span>
                        <small>{member.platform}</small>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            ) : null}
            <ChimmyAnswerModeToggle value={answerMode} onChange={setAnswerMode} disabled={busy}>
              <ChimmyFunModeToggle value={funMode} onChange={setFunMode} disabled={busy} />
            </ChimmyAnswerModeToggle>
            {answerOptionsOpen && scopeId ? <ChimmyTrades key={scopeId} leagueId={scopeId} onAsk={(question) => {
              setDraft(question)
              setAnswerOptionsOpen(false)
              inputRef.current?.focus()
            }} /> : null}
          </div>
        </details>
      </div>

      <div className="af-cm-thread">
        {turns.length === 0 && historyFailed ? (
          /*
           * E2: a failed history read is NOT "Nothing asked yet." — that told someone with a real
           * transcript they had never asked Chimmy anything. Say the read failed, and offer it again.
           */
          <div className="af-cm-empty" role="alert">
            <p className="af-cm-empty-t">{m.historyFailed}</p>
            <p className="af-cm-empty-b">{m.historyFailedBody}</p>
            <div className="af-cm-retryrow">
              <button type="button" className="af-cm-retry" onClick={retryHistory}>
                <RotateCcw size={13} aria-hidden />
                {m.tryAgain}
              </button>
            </div>
          </div>
        ) : turns.length === 0 && unanswered ? (
          /* A failed or unsent first question is not "Nothing asked yet." — say it went unanswered. */
          <div className="af-cm-empty" role="alert">
            <p className="af-cm-empty-t">{m.notAnswered}</p>
            <p className="af-cm-empty-b">{m.questionBelow}</p>
          </div>
        ) : turns.length === 0 ? (
          <div className="af-cm-empty">
            <p className="af-cm-empty-t">{t(scope ? 'Ask about your league' : 'Ask about your leagues')}</p>
            <div className="af-cm-quick">
              {quickPrompts.map((q) => (
                /*
                 * Fills the box rather than sending. One tap on a suggestion used
                 * to spend tokens on a question the user had not finished choosing.
                 */
                <button key={q} type="button" className="af-cm-quickbtn" onClick={() => setDraft(t(q))}>
                  <span>{t(q)}</span>
                  {/* V9: a pencil, not ↗ — a tap writes the question into the box, it never sends. */}
                  <PencilLine size={13} aria-hidden />
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((t) => (
            <div
              key={t.id}
              className="af-cm-turn"
              data-role={t.role}
              data-carried={t.carried ? 'true' : undefined}
              data-turn-id={t.id}
              data-superseded={t.role === 'chimmy' && newerById.has(t.id) ? 'true' : undefined}
            >
              <span className="af-cm-turn-author">
                {t.role === 'chimmy' ? 'Chimmy' : m.you}
                {t.carried ? m.earlier : ''}
              </span>

              {/* Answer polish: superseded tag, then the engine's verdict, then the bid card — above the prose. */}
              {t.role === 'chimmy' && newerById.has(t.id) ? (
                <ChimmyNewerAnswerTag onJump={() => jumpToTurn(newerById.get(t.id) as string)} />
              ) : null}
              {/* Re-read at render: a turn restored from sessionStorage is not re-validated on the way in. */}
              {t.role === 'chimmy' && readChimmyVerdict(t.verdict) ? <ChimmyVerdictChip verdict={readChimmyVerdict(t.verdict)!} /> : null}
              {t.role === 'chimmy' && t.recalledPastChats === true ? <ChimmyPastChatsChip /> : null}
              {t.role === 'chimmy' && readChimmyFaabCard(t.faabPlan) ? <ChimmyFaabBidCard card={readChimmyFaabCard(t.faabPlan)!} /> : null}

              {t.role === 'chimmy' && readPortfolioEvidence(t.portfolio) ? <ChimmyPortfolioCard evidence={readPortfolioEvidence(t.portfolio)!} onEvidenceChange={portfolio => setTurns(all => all.map(x => x.id === t.id ? { ...x, portfolio } : x))} onAsk={(prompt, state) => {
                setTurns(all => all.map(x => x.id === t.id && x.portfolio ? { ...x, portfolio: { ...x.portfolio, state } } : x))
                setDraft(chimmyFollowUpText(prompt, language))
              }} /> : null}
              {t.role === 'chimmy' && t.scenario ? <ChimmyScenarioCard scenario={t.scenario} /> : null}
              {t.role === 'chimmy' && readDeepAnalysisPreview(t.analysisPreview) ? (
                <ChimmyAnalysisPreview preview={readDeepAnalysisPreview(t.analysisPreview)!} busy={busy}
                  onUnlock={analysisRequestRef.current?.turnId === t.id ? () => void unlockOffer() : undefined}
                  onRefresh={t.retryQuestion ? () => void send(t.retryQuestion!, { summaryOnly: true }) : undefined}
                />
              ) : t.role === 'chimmy' ? (
                <>
                  <ChimmyRichText text={t.text} className="af-cm-turn-text af-cm-rich" />
                  {readChimmyGif(t.gif) ? <ChimmyGif gif={readChimmyGif(t.gif)!} /> : null}
                  {readProUpsell(t.proUpsell).length > 0 ? <ChimmyProUpsell tools={readProUpsell(t.proUpsell)} /> : null}
                </>
              ) : (
                <div><p className="af-cm-turn-text">{t.text}</p>{t.imagePreview ? <ChimmyScreenshot src={t.imagePreview} name={t.imageName} /> : null}{t.imageNotSaved ? <ChimmyPictureNotSaved showing={Boolean(t.imagePreview)} /> : null}</div>
              )}

              {t.role === 'chimmy' && t.choices?.length && t.retryQuestion ? (
                <div className="af-cm-quick af-cm-choices" role="group" aria-label={m.askInOne}>
                  {t.choices.map((c) => (
                    <button
                      key={c.leagueId}
                      type="button"
                      className="af-cm-quickbtn"
                      disabled={busy}
                      onClick={() => askIn(c.leagueId, t.retryQuestion as string, t.id)}
                    >
                      <span>{m.askIn(c.leagueName)}</span>
                      <ArrowUpRight size={13} aria-hidden />
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Contract 1: a public answer says so. */}
              {t.role === 'chimmy' && t.isPublic ? (
                <p className="af-cm-public">{onlyYou}</p>
              ) : null}

              {/*
                Contract: an answer says what it could see. Grounded names the
                league; ungrounded says so in as many words. There is deliberately
                no third "unknown" rendering — if the route did not report, that is
                the ungrounded case and it should read like one.
              */}
              {t.role === 'chimmy' && t.grounding ? (
                t.grounding.grounded ? (
                  /*
                    "synced 12 min ago", amber past three hours, with a one-league Refresh on the
                    newest answer. The exact timestamp stays beside it for anyone who wants it.
                  */
                  <ChimmyGroundingLine
                    leagueId={t.grounding.leagueId ?? null}
                    leagueName={t.grounding.leagueName ?? null}
                    lastSyncedAt={t.grounding.lastSyncedAt ?? null}
                    offerRefresh={t.id === lastChimmyId && !busy}
                  />
                ) : (
                  <p className="af-cm-grounding" data-grounded="false">
                    {m.couldNotRead}
                  </p>
                )
              ) : null}
              {t.role === 'chimmy' && t.connectedScope?.length ? (
                <div className="af-cm-connected-used">
                  <strong>{m.connectedUsed}</strong>
                  <div>{t.connectedScope.map((league) => (
                    <span key={league.leagueId} data-available={league.rosterStatus === 'available' || undefined}>
                      {league.leagueName} · {league.rosterStatus === 'available' ? m.players(league.playerCount) : m.unavailable}
                    </span>
                  ))}</div>
                </div>
              ) : null}

              {/*
                Directly under the grounding line, because the two are one
                statement: grounding says WHICH league it could see, this says
                what inside it the answer actually rests on and what it could
                not read. Above the platform hand-off on purpose — "go make this
                change on Sleeper" is the most action-shaped thing here, and the
                caveats belong before the action, not under it.
              */}
              {t.role === 'chimmy' && t.evidence ? (
                <ChimmyEvidenceBlock evidence={t.evidence} />
              ) : null}
              {t.role === 'chimmy' && t.bracketEvidence ? <BracketEvidenceCard evidence={t.bracketEvidence} /> : null}


              {t.role === 'chimmy' && t.actionCards?.length
                ? t.actionCards.map((card) => <ChimmyActionCard key={card.actionId} card={card} />)
                : null}
              {t.role === 'chimmy' && t.musicCard ? <ChimmyMusicCard card={t.musicCard} /> : null}

              {t.role === 'chimmy' && t.advice ? (
                <ChimmyAdviceFollow
                  advice={t.advice}
                  onVoted={(vote) =>
                    setTurns((all) =>
                      all.map((x) => (x.id === t.id && x.advice ? { ...x, advice: { ...x.advice, vote } } : x)),
                    )
                  }
                />
              ) : null}

              {t.role === 'chimmy' && t.players?.length ? (
                <PlayerChips players={t.players} />
              ) : null}

              {t.role === 'chimmy' && t.handoff ? (
                <a
                  className="af-cm-handoff"
                  href={t.handoff.href}
                  target={t.handoff.href.startsWith('http') ? '_blank' : undefined}
                  rel={t.handoff.href.startsWith('http') ? 'noopener noreferrer' : undefined}
                >
                  {t.handoff.label} ↗
                </a>
              ) : null}

              {/* Which answer mode shaped this reply — only when the server said so. */}
              {t.role === 'chimmy' && answeredModeLabel(t.mode, language) ? (
                <span className="af-cm-mode-tag" data-mode={t.mode ?? undefined}>
                  {answeredModeLabel(t.mode, language)}
                </span>
              ) : null}

              {/* Cost sits alongside the answer — never hidden until checkout. */}
              {/* 0 is only ever reported for a charge refunded because no answer was delivered. */}
              {t.role === 'chimmy' && t.cost != null ? (
                <span className="af-cm-cost af-num">{t.cost === 0 ? m.notCharged : m.tokens(t.cost)}</span>
              ) : null}
              {/* An answer the plan covered says so — "Included with AF Pro · 37 of 100 today". */}
              {t.role === 'chimmy' && t.plan ? (
                <span className="af-cm-cost af-cm-plan af-num" data-included={t.plan.included ? 'true' : 'false'}>
                  {describeAnswerAllowance(t.plan, language)}
                </span>
              ) : null}

              {/*
                Thumbs up / down — delivered answers only. Tagged with the tools the answer used
                and the screen it was asked from, so a rating joins to the question it is about.
              */}
              {/*
                Copy and the thumbs share ONE row at the foot of an answer (2026-11-24, the simplify pass).
                They were two rows — Copy under the prose, the thumbs at the bottom — around four more, so an
                answer carried seven rows of controls. Copy is offered for a written answer only, as before.
              */}
              {t.role === 'chimmy' && (t.answerId || !readDeepAnalysisPreview(t.analysisPreview)) ? (
                <div className="af-cm-answer-foot" data-testid="chimmy-answer-foot">
                  {!readDeepAnalysisPreview(t.analysisPreview) ? <ChimmyCopyActions text={t.text} /> : null}
                  {t.answerId ? (
                    <ChimmyAnswerRating
                      answerId={t.answerId}
                      rating={t.rating ?? null}
                      leagueId={(t.grounding?.grounded === true ? t.grounding.leagueId : null) ?? scopeId ?? null}
                      surface={drawerFeedbackSurface(pageSurface, Boolean(scopeId))}
                      mode={t.mode ?? answerMode}
                      entry={questionEntry({ coreSurface: pageSurface, source })}
                      tools={t.tools ?? []}
                      onRated={(rating) => setTurns((all) => all.map((x) => (x.id === t.id ? { ...x, rating } : x)))}
                    />
                  ) : null}
                </div>
              ) : null}

              {/*
                Right after a useful answer is when "want this on your phone?" makes sense — the
                only other asks live on settings screens (measured 2026-09-25: 0 of 110 users had
                push on). Under the latest delivered answer only; it hides itself for anyone who
                has already answered, and for two weeks after "Not now".
              */}
              {t.role === 'chimmy' && t.id === lastChimmyId && t.answerId && !busy ? (
                <PushOptInPrompt className="af-cm-pushask" />
              ) : null}

              {/*
                What to ask next. Same contract as the quick prompts: a tap fills the box and
                spends nothing — sending is still the user's decision.
              */}
              {t.role === 'chimmy' && t.id === lastChimmyId && t.followUps?.length && !busy ? (
                <div className="af-cm-quick af-cm-followups" role="group" aria-label={m.askNext}>
                  {t.followUps.map((q) => (
                    <button key={q} type="button" className="af-cm-quickbtn" onClick={() => setDraft(chimmyFollowUpText(q, language))}>
                      <span>{chimmyFollowUpText(q, language)}</span>
                      <PencilLine size={13} aria-hidden />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        )}
        {busy ? <div className="af-cm-turn" data-role="chimmy"><p className="af-cm-turn-text af-cm-typing">{turns[turns.length - 1]?.imageName ? m.readingShot : m.checking}</p></div> : null}
        {/*
          * ⚠ "Nothing was charged." USED TO BE APPENDED TO EVERY ERROR, and it is
          * not always true: route.ts:2848 returns a 500 AFTER the spend at 1883,
          * so a charged request could report itself as free. A blanket
          * reassurance about money is the one kind you cannot bluff.
          *
          * Each message in CHIMMY_ERROR_COPY now states the charge outcome only
          * where it is KNOWN — the gates say the question was not sent, the
          * balance case says the answer was not bought. The generic fallback
          * says nothing about charging, which is the honest position when we
          * genuinely do not know.
          */}
        {verifyAsk ? (
          /* Asking again spends tokens, so it never re-sends on its own — only on a tap. */
          <ImportVerifyGate
            email={null}
            returnTo={typeof window === 'undefined' ? '/core' : `${window.location.pathname}${window.location.search}`}
            step="chimmy"
            autoResume={false}
            resuming={busy}
            onResume={() => void send(verifyAsk.question)}
            title={m.verifyTitle}
            resumeNote={m.verifyNote}
          />
        ) : null}
        {error ? <p className="af-cm-error">{chimmyNoteText(error, language)}</p> : null}
        {error && retryAsk?.message === error ? (
          <div className="af-cm-retryrow">
            <span>{m.questionBack}</span>
            <button
              type="button"
              className="af-cm-retry"
              disabled={busy}
              onClick={() => {
                setRetryAsk(null)
                /*
                 * An offer still open here means the unlock is what failed: every other question closes
                 * it first. Repeat that same unlock, never a new question. It keeps its request id, so a
                 * charge that went through before the connection dropped is not made twice.
                 */
                if (!unlockOffer()) void send(retryAsk.question)
              }}
            >
              <RotateCcw size={13} aria-hidden />
              {m.tryAgain}
            </button>
          </div>
        ) : null}
        {outOfAnswers ? (
          <div className="af-cm-outofanswers" role="status">
            <p className="af-cm-outofanswers-title">{outOfAnswers.title}</p>
            <p className="af-cm-outofanswers-body">{outOfAnswers.body}</p>
            {outOfAnswers.actions.length > 0 ? (
              <div className="af-cm-outofanswers-actions">
                {outOfAnswers.actions.map((a) => (
                  <Link
                    key={a.href}
                    href={a.href}
                    className="af-cm-outofanswers-btn"
                    data-primary={a.primary ? 'true' : undefined}
                  >
                    {a.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {screenshot ? (
        <div className="af-cm-replybar">
          <span className="af-cm-replybar-label">{m.screenshot}</span>
          <span className="af-cm-replybar-text">{pendingImagePreview ? <img src={pendingImagePreview} alt={m.shotPreview} style={{ maxWidth: 160, maxHeight: 120, objectFit: 'contain' }} /> : null}{screenshot.name}</span>
          <button
            type="button"
            className="af-cm-replybar-x"
            aria-label={m.removeShot}
            onClick={() => {
              setScreenshot(null)
              if (screenshotRef.current) screenshotRef.current.value = ''
            }}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : null}
      {pendingScreenQuestion && pendingScreenQuestion.scopeKey === threadKey(scopeId) && pendingScreenQuestion.userId === userId && (
        <aside className="af-cm-hint" role="status" aria-label={m.suggested}>
          <p>{m.suggestedNote}</p>
          <p>{pendingScreenQuestion.text}</p>
          <button type="button" className="af-cm-quickbtn" disabled={busy} onClick={() => {
            const question = pendingScreenQuestion.text
            setDraft(current => current.trim() ? current.trimEnd() + '\n\n' + question : question)
            setPendingScreenQuestion(null)
          }}>{m.addSuggested}</button>
          <button type="button" className="af-cm-quickbtn" onClick={() => setPendingScreenQuestion(null)}>{m.keepMine}</button>
        </aside>
      )}
      {userId && !publicMode && conversationReady ? (
        <ChimmyLocalTools
          key={JSON.stringify([userId, threadKey(scopeId)])}
          disabled={busy}
          draft={draft}
          language={language}
          attached={screenshot}
          answer={turns.find(turn => turn.id === lastChimmyId)?.text ?? ''}
          onInsert={(text, original) => {
            setDraft(current => current.trim() ? current.trimEnd() + '\n\n' + text : text)
            if (original && original === screenshot) {
              setScreenshot(null)
              if (screenshotRef.current) screenshotRef.current.value = ''
            }
            requestAnimationFrame(() => inputRef.current?.focus())
          }}
        />
      ) : null}
      {emojiOpen ? <EmojiPicker onSelect={insertEmoji} onClose={() => setEmojiOpen(false)} /> : null}
      <form
        className="af-cm-composer"
        onSubmit={(e) => {
          e.preventDefault()
          setEmojiOpen(false)
          send(draft)
        }}
      >
        <input
          ref={screenshotRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file && file.size > 5 * 1024 * 1024) {
              setError('Screenshot must be 5 MB or smaller.')
            } else if (file) {
              setScreenshot(file)
              setError(null)
            }
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="af-cm-icon"
          aria-label={m.attachShot}
          title={m.attachShot}
          disabled={busy}
          onClick={() => screenshotRef.current?.click()}
        >
          <ImagePlus size={18} aria-hidden />
        </button>
        {/*
          No GIF button, on purpose: a GIF picked here is a remote URL, and /api/chat/chimmy takes text
          plus an uploaded screenshot file. A GIF-only turn would still be a paid question with nothing
          for Chimmy to read, and the saved conversation (GET /api/chat/chimmy) would drop it on reload.
        */}
        <button
          type="button"
          className="af-cm-icon"
          aria-label={t('Emoji')}
          title={t('Emoji')}
          aria-pressed={emojiOpen}
          onClick={() => setEmojiOpen((open) => !open)}
        >
          <Smile size={18} aria-hidden />
        </button>
        {/*
          One line that grows as you type (CSS `field-sizing: content`, capped), not a two-line box
          with a resize grip — the grip was the only thing in the composer that looked broken.
        */}
        <textarea
          ref={inputRef}
          rows={1}
          className="af-cm-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={e => {
            const file = Array.from(e.clipboardData.files).find(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type))
            if (!file) return
            e.preventDefault()
            if (file.size > 5 * 1024 * 1024) setError('Screenshot must be 5 MB or smaller.')
            else { setScreenshot(file); setError(null) }
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); setEmojiOpen(false); send(draft) }
          }}
          placeholder={t(publicMode ? 'Ask Chimmy about this league…' : 'Ask Chimmy…')}
          aria-label={t('Message')}
          /*
           * NOT disabled while Chimmy answers: disabling the box dropped the phone keyboard on every
           * question. You can type the next one; `send` already refuses while busy and keeps the draft,
           * and the send button stays disabled until the answer lands.
           */
          aria-busy={busy || undefined}
        />
        {/*
          The send button never takes focus (2026-12-23). Pressing it moved focus out of the box, so a
          phone put the keyboard away after every question; the shared composer had the same fault
          (owner: "when I send a message the message box closes"). The press still submits the form.
        */}
        <button
          type="submit"
          className="af-cm-send"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          aria-label={t('Send to Chimmy')}
          title={t('Send to Chimmy')}
          disabled={busy || (!draft.trim() && !screenshot)}
        >
          <Send size={16} aria-hidden />
        </button>
      </form>
      {/*
        Cost before the spend, in the chrome, not after the click. "May": four
        paths in the route answer for free, so "each answer costs" was untrue.
      */}
      <p className="af-cm-costnote">
        {answerMode === 'fast_take'
          ? m.costSummary
          : planStatus
            ? describeAllowanceNote(planStatus, tokenCost, language)
            : m.costDeep}
      </p>
    </div>
  )
}
