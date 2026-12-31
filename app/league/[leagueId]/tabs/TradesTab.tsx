'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import '@/components/core-app/af-core.css'
import '@/components/league/league-transactions.css'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useVisibleRefresh } from '@/hooks/useVisibleRefresh'
import { LeagueTypeGradeNote } from '@/components/league/LeagueTypeGradeNote'
import type { LeagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import type { LeagueTeamSlot, UserLeague } from '@/app/dashboard/types'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import '@/components/dynasty/dynasty-details.css'
import { PlayerImage } from '@/app/components/PlayerImage'
import { TeamLogo } from '@/app/components/TeamLogo'
import PlayerHeadshot from '@/components/league/PlayerHeadshot'
import type { LeagueTradeHistoryItem } from '@/components/league/types'
import { mirrorLetter, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { assetValues, gradeReasons, type importedTradeTimelineRows, type TimelineAsset } from '@/lib/core-app/importedTradeTimeline'

/** One completed trade from an imported league's history, as the panel returns it (`?history=1`). */
type ImportedHistoryRow = ReturnType<typeof importedTradeTimelineRows>[number]
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { LeagueTradeBlockPanelItem } from '@/components/league/types'
import type { GradeLetter } from '@/lib/trade-intel/gradeScale'
import { ZombieTradePolicyCard } from '@/components/zombie/ZombieTradePolicyCard'
import { openChimmyWithPrompt } from '@/lib/dashboard/open-chimmy-with-prompt'
import { isNflRedraftCoreDashboardFromUserLeague } from '@/lib/league/is-nfl-redraft-core-dashboard'
import { shadowDisclosure } from '@/lib/league/write-authority'
import { ProposeTradeModal } from './ProposeTradeModal'
import { LeagueSurfaceState } from '@/components/league/LeagueSurfaceState'
import { ReverseTradeDialog } from '@/components/league-trade/ReverseTradeDialog'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { TradeSentence } from '@/components/trades/TradeParts'
import { gradeOfTeam, sentenceOfTrade } from '@/lib/trades/tradeSides'
import { TeamTradeBlock } from '@/components/core-app/screens/TeamTradeBlock'
import { TradeReviewPanel } from '@/components/trade-review/TradeReviewPanel'
import { reviewIdFor } from '@/lib/trade-review/reviewIdStore'
import { previewGenericTradeReversal, requestGenericTradeReversal } from '@/lib/trade-reversal/client'
import { SleeperOffersNotice } from '@/components/trades/SleeperOffersNotice'
import { Crest, TradeProposeGrid } from '@/components/league/TradeProposeGrid'
import { useTradeInterest } from '@/components/league/useTradeInterest'
import {
  groupTradeTimelineBySeason,
  tradeSeasonFromIso,
  tradeTimelineSeasons,
} from '@/lib/trade-intel/tradeTimeline'

/**
 * The league Trades tab — design-refs/trade-center-handoff, League artboard.
 *
 * Every trade in this league, and the ones with the viewer's name on them:
 *
 *   1. Needs your action — offers waiting on the viewer, provider offers that
 *      can only be answered on the provider, and reviews waiting on the
 *      commissioner.
 *   2. Your trades — active, then completed.
 *   3. League trade log — every league. An imported league's completed trades come from the graded
 *      history (`?history=1`); see "RESTORED ON THE ONE GRADE" below.
 *   4. Trade block — what managers have flagged available.
 *
 * One read: `/api/league/trades-panel` (pending + completed offers + native history + block).
 *
 * 🛑 RETIRED FOR IMPORTED LEAGUES (Guap, 2026-09-25: "retire it, link to /core"). This tab also read
 * `/api/league/trade-grades` — the completed ledger graded on REALIZED POINTS — and merged it into the
 * log beside the panel's own completed provider trades, which carry the one grade. The same trade
 * therefore appeared twice (once "COMPLETED", once falling through to "Pending"), and the ledger's
 * copy printed "COMPLETED · EVEN" beside a board that graded it F. That read is gone. An imported
 * league's full history, on the one grade, lives in the Trade Center; this tab links there.
 *
 * ✅ RESTORED ON THE ONE GRADE (Guap, 2026-09-27: "bring them back, graded"). The retirement was about
 * the SECOND letter, not about showing history. The panel now returns the league's completed history
 * carrying THE grade (`leagueGrade`, the Trade Center's letter for the same trade), built by the same
 * `importedTradeTimelineRows`. The realized-points ledger is still never read, and `realizedGrade` is
 * deliberately not drawn here — see `rowFromImportedTimeline`.
 * ⚠ A NATIVE league keeps its log here: its trades are never written to `transactionFact`, so the
 * Trade Center's history cannot show them.
 *
 * ⚠ A LETTER OR A REASON, NEVER A LETTER AS A FALLBACK. A pending trade has
 * produced nothing, an imported league's ledger cannot be scored, and a trade
 * with picks still pending is provisional. Each renders an em dash with its
 * reason, never a C that reads as "even".
 *
 * Settlement controls stay gated on the verified native shell. The proposal
 * builder itself is league-wide: native leagues can send an offer and imported
 * leagues can build an explicitly labelled shadow plan for their source app.
 */

type TradesTabProps = {
  league: UserLeague
  teams: LeagueTeamSlot[]
}

type YourTab = 'active' | 'completed'
type LogFilter = 'all' | 'completed' | 'pending' | 'closed'

type PanelResponse = {
  /** The league type every grade here is priced under, and how we know it. */
  leagueType?: LeagueTypeBasis | null
  tradeBlock?: LeagueTradeBlockPanelItem[]
  /** What the block can and cannot show on this platform; null for a native league. */
  tradeBlockNote?: string | null
  /** False when the read itself failed, which is not the same as nobody having listed a player. */
  tradeBlockReadable?: boolean
  activeTrades?: LeagueTradeHistoryItem[]
  /** Native completed and closed negotiation history, privacy-filtered by the server. */
  historyTrades?: LeagueTradeHistoryItem[]
  /** An imported league's completed history on the one grade. Only on a `?history=1` read. */
  importedHistory?: { rows: ImportedHistoryRow[]; available: boolean }
  /** Commissioner-only, native leagues only: trades that have executed and may be reversed. */
  executedTrades?: LeagueTradeHistoryItem[]
  activeCount?: number
  providerPendingCount?: number
  providerLeagueUrl?: string
  pending?: { scanned: boolean; reason: string | null; platform: string; leagueUrl: string | null }
  /** Provider offers in the shape the builder reloads — structured picks, FAAB and player ids. */
  pendingOffers?: BuilderOffer[]
  error?: string
}

type BuilderOfferAsset = {
  playerId: string | null
  name: string
  position: string | null
  team: string | null
  isPick: boolean
  pickYear: number | null
  pickRound: number | null
  faabAmount: number | null
}

type BuilderOffer = {
  provider: 'sleeper' | 'yahoo'
  transactionId: string
  direction: 'incoming' | 'outgoing'
  partnerName: string
  proposedAt: string | null
  /** From the VIEWER's side in both directions: what leaves their roster. */
  give: BuilderOfferAsset[]
  get: BuilderOfferAsset[]
  /** THE grade for this offer, from the viewer's side (see `lib/decision-os/trade/tradeGrade.ts`). */
  leagueGrade?: TradeGradeView | null
  evaluation?: {
    action: 'accept' | 'counter' | 'decline' | 'review'
    recommendation: string
    valueGiven: number | null
    valueReceived: number | null
    /** Fairness grade from the canonical evaluator (A+…F), separate from each side's projected grade. */
    grade: string | null
    fairnessScore: number | null
    confidenceScore: number
    coverageStatus: 'complete' | 'partial' | 'blocked'
    coveragePct: number
  } | null
}

/** One side of a row in the league log. */
type LogSide = {
  name: string
  avatarUrl?: string | null
  you: boolean
  /** What this side RECEIVED — each column is named for the team that got it, beside its own letter. */
  gets: string
  /** Realized result in the trade's first scored season. */
  initialGrade: GradeLetter | null
  initialLabel: 'Then' | 'First'
  initialWhy?: string | null
  /** Realized result through the latest scored season. */
  grade: GradeLetter | null
  /** Shown INSTEAD of a letter — why there is none. */
  gradeWhy: string | null
}

type LogRow = {
  id: string
  kind: 'pending' | 'completed' | 'closed'
  season: string | null
  when: string
  sortKey: number
  a: LogSide
  b: LogSide
  extraSides: number
  status: { label: string; tone: 'warn' | 'violet' | 'good' | 'muted' }
  mine: boolean
  /** Viewer-relative direction, only for the viewer's own rows. */
  direction: 'incoming' | 'outgoing' | 'done' | null
  receiptNote?: string | null
  /** THE grade's own sentences — why it graded this way. Imported history only, for now. */
  why?: string[] | null
}

function watchStorageKey(leagueId: string): string {
  return `af-league-trade-block-watch-${leagueId}`
}

function readWatchSet(leagueId: string): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = window.localStorage.getItem(watchStorageKey(leagueId))
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    if (!Array.isArray(arr)) return new Set()
    return new Set(arr.map((x) => String(x)))
  } catch {
    return new Set()
  }
}

function shortDisplayName(full: string): string {
  const parts = full.trim().split(/\s+/)
  if (parts.length === 0) return full
  if (parts.length === 1) return parts[0] ?? full
  const first = parts[0] ?? ''
  const rest = parts.slice(1).join(' ')
  if (first.length <= 1) return full
  return `${first[0]}. ${rest}`
}

/** Position colour — the same assignment the Core Trade Center rows use. */
/** `strip` tints the trade-block card's owner strip in the position's colour. */
function positionAccent(pos: string): { border: string; label: string; strip: string } {
  const p = pos.toUpperCase()
  if (p === 'QB') return { border: 'border-pink-400/65', label: 'text-pink-300/90', strip: 'bg-pink-400/15' }
  if (p === 'RB') return { border: 'border-emerald-400/65', label: 'text-emerald-300/90', strip: 'bg-emerald-400/15' }
  if (p === 'WR') return { border: 'border-sky-400/70', label: 'text-sky-300/90', strip: 'bg-sky-400/15' }
  if (p === 'TE') return { border: 'border-orange-400/65', label: 'text-orange-300/90', strip: 'bg-orange-400/15' }
  if (['DL', 'DE', 'DT', 'NT'].includes(p)) return { border: 'border-amber-500/65', label: 'text-amber-300/90', strip: 'bg-amber-500/15' }
  if (p === 'LB') return { border: 'border-lime-400/55', label: 'text-lime-300/85', strip: 'bg-lime-400/15' }
  if (['DB', 'CB', 'S', 'SS', 'FS'].includes(p)) return { border: 'border-indigo-400/65', label: 'text-indigo-300/90', strip: 'bg-indigo-400/15' }
  if (p === 'K') return { border: 'border-yellow-400/55', label: 'text-yellow-200/85', strip: 'bg-yellow-400/15' }
  if (p === 'DEF' || p === 'DST') return { border: 'border-slate-400/60', label: 'text-slate-300/90', strip: 'bg-slate-400/15' }
  return { border: 'border-[var(--line2)]', label: 'text-[var(--muted)]', strip: 'bg-[var(--surface2)]' }
}

const PLATFORM_MARK: Record<string, string> = {
  sleeper: 'S',
  espn: 'E',
  yahoo: 'Y',
  cbs: 'C',
  mfl: 'M',
  fantrax: 'F',
  fleaflicker: 'L',
}
const PLATFORM_TONE: Record<string, string> = {
  sleeper: 'bg-[#1f2a4d] text-[#9fd4ff]',
  espn: 'bg-[#4a1414] text-[#ffb4b4]',
  yahoo: 'bg-[#3a1d55] text-[#dcb4ff]',
  fantrax: 'bg-[#123a2c] text-[#6fe3ad]',
  mfl: 'bg-[#3a2410] text-[#f0b46a]',
}

/** Grade letter colours from the handoff; the tile stays on the letter only. */
const GRADE_TONE: Record<string, { text: string; box: string }> = {
  A: { text: 'text-[#34d399]', box: 'border-[#34d399]/30 bg-[#34d399]/10' },
  B: { text: 'text-[#5eead4]', box: 'border-[#5eead4]/30 bg-[#5eead4]/10' },
  C: { text: 'text-[#fbbf24]', box: 'border-[#fbbf24]/30 bg-[#fbbf24]/10' },
  D: { text: 'text-[#fb923c]', box: 'border-[#fb923c]/30 bg-[#fb923c]/10' },
  F: { text: 'text-[#fb5b78]', box: 'border-[#fb5b78]/30 bg-[#fb5b78]/10' },
}

const STATUS_TONE: Record<LogRow['status']['tone'], string> = {
  warn: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
  violet: 'border-violet-400/30 bg-violet-400/10 text-violet-200',
  good: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200',
  muted: 'border-[var(--line2)] bg-[var(--surface2)] text-[var(--muted)]',
}

const EYEBROW = 'font-mono font-bold uppercase tracking-[0.14em]'

/**
 * True inside a dynasty league's Trades tab: the violet review tones become the Dynasty Era gold.
 * Defaults to false, so a card rendered anywhere else keeps its violet exactly as before.
 */
const DynastyEraContext = createContext(false)
/** The violet tone, on a dynasty league. */
const DYNASTY_STATUS_TONE = 'dyd-review-chip'

/**
 * Reads a numeric league setting out of the ingested settings snapshot —
 * the same key drift lib/core-app/commissionerHub.ts documents: the importer
 * renames Sleeper's `trade_deadline` to `trade_deadline_week`, and Sleeper's
 * own payload is often nested one level down.
 */
function readSetting(settings: unknown, keys: string[]): number | null {
  if (!settings || typeof settings !== 'object') return null
  const bag = settings as Record<string, unknown>
  for (const key of keys) {
    const raw = bag[key]
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw)
  }
  const nested = bag.settings
  if (nested && typeof nested === 'object' && nested !== bag) return readSetting(nested, keys)
  return null
}

function whenLabel(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return iso
  const days = Math.floor((Date.now() - t) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function joinNames(xs: Array<{ label?: string; name?: string | null }>): string {
  const names = xs.map((x) => x.label ?? x.name ?? '').filter(Boolean)
  return names.length > 0 ? names.join(', ') : '—'
}

function statusOf(t: LeagueTradeHistoryItem): LogRow['status'] {
  const s = t.status ?? 'pending'
  if (s === 'pending_on_sleeper') return { label: 'Pending · on Sleeper', tone: 'warn' }
  if (s === 'pending_on_yahoo') return { label: 'Pending · on Yahoo', tone: 'warn' }
  if (s === 'pending_on_espn') return { label: 'Pending · on ESPN', tone: 'warn' }
  if (s === 'awaiting_commissioner') return { label: 'Commissioner review', tone: 'violet' }
  if (s === 'awaiting_votes') return { label: 'League vote', tone: 'violet' }
  if (s === 'accepted' || s === 'scheduled') return { label: 'Accepted · settling', tone: 'good' }
  if (s === 'processed') return { label: 'Approved · completed', tone: 'good' }
  if (s === 'reversed') return { label: 'Completed · reversed', tone: 'muted' }
  if (s === 'rejected') return { label: 'Declined', tone: 'muted' }
  if (s === 'cancelled') return { label: 'Cancelled', tone: 'muted' }
  if (s === 'countered') return { label: 'Countered', tone: 'violet' }
  if (s === 'vetoed') return { label: 'Vetoed', tone: 'muted' }
  if (s === 'expired') return { label: 'Expired', tone: 'muted' }
  return { label: 'Pending', tone: 'warn' }
}

/** A native or provider offer, as one row of the league log. */
function rowFromActive(t: LeagueTradeHistoryItem): LogRow {
  const viewerSide = t.direction !== 'complete'
  const sent = joinNames(t.sent)
  const received = joinNames(t.received)
  const why = t.status?.startsWith('pending_on_') ? `pending on ${t.status.slice('pending_on_'.length)}` : 'pending'
  if (viewerSide) {
    return {
      id: t.id,
      kind: 'pending',
      when: whenLabel(t.timestamp),
      sortKey: Date.parse(t.timestamp) || 0,
      season: tradeSeasonFromIso(t.timestamp),
      a: { name: 'You', you: true, gets: received, initialGrade: null, initialLabel: 'Then', grade: null, gradeWhy: why },
      b: { name: t.partnerName, you: false, gets: sent, initialGrade: null, initialLabel: 'Then', grade: null, gradeWhy: why },
      extraSides: 0,
      status: statusOf(t),
      mine: true,
      /* `viewerSide` already excludes 'complete'; the type does not know that. */
      direction: t.direction === 'complete' ? null : t.direction,
    }
  }
  /* A commissioner's view of two other managers: proposer first. */
  return {
    id: t.id,
    kind: 'pending',
    season: tradeSeasonFromIso(t.timestamp),
    when: whenLabel(t.timestamp),
    sortKey: Date.parse(t.timestamp) || 0,
    a: { name: t.partnerName, you: false, gets: received, initialGrade: null, initialLabel: 'Then', grade: null, gradeWhy: why },
    b: { name: 'Receiving team', you: false, gets: sent, initialGrade: null, initialLabel: 'Then', grade: null, gradeWhy: why },
    extraSides: 0,
    status: statusOf(t),
    mine: false,
    direction: null,
  }
}

/** A completed or closed AllFantasy-native negotiation. */
function rowFromNativeHistory(t: LeagueTradeHistoryItem): LogRow {
  /*
   * A completed PROVIDER trade (Sleeper/Yahoo) is listed from the viewer's side — `sent` is what the
   * viewer sent — and carries no proposer/receiver names. Side A is therefore the viewer. It used to
   * be labelled with the partner's name above the viewer's own assets, which put a letter under the
   * wrong manager once these rows were graded.
   */
  const providerRow = String(t.status ?? '').startsWith('completed_on_')
  const completed = t.status === 'processed' || t.status === 'reversed' || providerRow
  const viewerIsA = providerRow || Boolean(t.viewerIsProposer)
  const viewerIsB = !providerRow && Boolean(t.viewerIsReceiver)
  const viewerIsParticipant = Boolean(t.viewerIsParticipant || viewerIsA || viewerIsB)
  const noGradeWhy = t.decisionReceipt?.reason
    ?? t.proposalGradeReason
    ?? (completed ? 'event-time value not captured' : 'closed before completion')
  const proposalGrade = ['A', 'B', 'C', 'D', 'F'].includes(String(t.proposalGrade))
    ? t.proposalGrade as GradeLetter
    : null
  const frozenProposer = t.decisionReceipt?.participantDecisions[0] ?? null
  const frozenReceiver = t.decisionReceipt?.participantDecisions[1] ?? null
  /*
   * THE OTHER SIDE'S LETTER IS THE MIRROR (lib/decision-os/trade/tradeGrade.ts). It was recomputed
   * here as (given − received) / received — a rule of its own, not the inverse of the first side's —
   * so the two letters on one row could fail to mirror. A frozen receipt letter is evidence and is
   * shown as recorded.
   */
  const receiverProposalGrade = frozenReceiver?.grade && ['A', 'B', 'C', 'D', 'F'].includes(frozenReceiver.grade)
    ? frozenReceiver.grade as GradeLetter
    : mirrorLetter(proposalGrade)
  const currentGrade = ['A', 'B', 'C', 'D', 'F'].includes(String(t.currentGrade))
    ? t.currentGrade as GradeLetter
    : null
  const receiverCurrentGrade = mirrorLetter(currentGrade)
  const unresolved = (t.currentUnresolvedAssets ?? []).slice(0, 2).join(', ')
  const currentWhy = currentGrade
    ? null
    : unresolved
      ? `Now unavailable: ${unresolved}`
      : noGradeWhy
  return {
    id: `native:${t.id}`,
    kind: completed ? 'completed' : 'closed',
    season: tradeSeasonFromIso(t.timestamp),
    when: whenLabel(t.executedAt ?? t.timestamp),
    sortKey: Date.parse(t.executedAt ?? t.timestamp) || 0,
    a: {
      name: providerRow ? 'You' : t.proposerName ?? (viewerIsA ? 'You' : t.partnerName),
      avatarUrl: t.proposerAvatarUrl ?? (viewerIsA ? t.viewerAvatarUrl : t.partnerAvatarUrl) ?? null,
      you: viewerIsA,
      gets: joinNames(t.received),
      initialGrade: (frozenProposer?.grade as GradeLetter | null | undefined) ?? proposalGrade,
      initialLabel: 'Then',
      initialWhy: frozenProposer?.reason ?? t.proposalGradeReason ?? null,
      grade: currentGrade,
      gradeWhy: currentWhy,
    },
    b: {
      name: providerRow ? t.partnerName : t.receiverName ?? (viewerIsB ? 'You' : t.partnerName),
      avatarUrl: t.receiverAvatarUrl ?? (viewerIsB ? t.viewerAvatarUrl : t.partnerAvatarUrl) ?? null,
      you: viewerIsB,
      gets: joinNames(t.sent),
      initialGrade: receiverProposalGrade,
      initialLabel: 'Then',
      initialWhy: frozenReceiver?.reason ?? t.proposalGradeReason ?? null,
      grade: receiverCurrentGrade,
      gradeWhy: currentWhy,
    },
    extraSides: Math.max(0, (t.participantSides?.length ?? 2) - 2),
    status: statusOf(t),
    mine: viewerIsParticipant,
    direction: viewerIsParticipant ? 'done' : null,
    receiptNote: t.decisionReceipt
      ? `${t.decisionReceipt.completeness === 'complete' ? 'Verified' : 'Partial'} ${t.decisionReceipt.format.replaceAll('_', ' ')} receipt${t.decisionReceipt.participantOutcomes.length ? ` · ${t.decisionReceipt.participantOutcomes.map((outcome, index) => `T${index + 1} ${outcome.deltaPct >= 0 ? '+' : ''}${outcome.deltaPct.toFixed(1)}%`).join(' · ')}` : ''}`
      : null,
  }
}

/** "Woody Marks · 1,240, 2027 round 3 · 610" — each asset with the league value THE grade priced it at. */
function assetsWithValues(assets: TimelineAsset[], values: Array<number | null>): string {
  if (assets.length === 0) return '—'
  return assets
    .map((a, i) => {
      const drafted = a.gradedAs ? ` (drafted ${a.gradedAs})` : ''
      const v = values[i]
      return `${a.label}${drafted}${v != null ? ` · ${Math.round(v).toLocaleString()}` : ''}`
    })
    .join(', ')
}

/**
 * A completed trade from an imported league's history (2026-09-27).
 *
 * 🛑 THE ONE GRADE ONLY. The 2026-09-25 retirement was about a SECOND letter — the realized-points
 * ledger printing "EVEN" beside a board that said F. This row carries `leagueGrade`, the letter the
 * Trade Center shows for the same trade, and deliberately drops the row's `realizedGrade`: bringing
 * that back here would rebuild exactly the contradiction that was retired.
 *
 * "Then" stays an em dash with its reason: nothing recorded a grade when the trade was made on Sleeper.
 */
function rowFromImportedTimeline(t: ImportedHistoryRow): LogRow {
  const g = t.leagueGrade
  const graded = g?.graded ? g : null
  const sentValues = graded ? assetValues(t.sent, graded.lines, 'give') : []
  const receivedValues = graded ? assetValues(t.received, graded.lines, 'get') : []
  const aYou = t.sideAYou === true
  const bYou = t.sideBYou === true
  const noThen = 'no grade was recorded when this trade was made'
  const nowWhy = g && !g.graded ? g.reason : graded ? null : 'league values could not be read for this trade'
  return {
    id: `imported:${t.id}`,
    kind: 'completed',
    season: tradeSeasonFromIso(t.timestamp),
    when: whenLabel(t.timestamp),
    sortKey: Date.parse(t.timestamp) || 0,
    a: {
      name: aYou ? 'You' : t.sideAName,
      you: aYou,
      gets: assetsWithValues(t.received, receivedValues),
      initialGrade: null,
      initialLabel: 'Then',
      initialWhy: noThen,
      grade: graded ? graded.letter : null,
      gradeWhy: nowWhy,
    },
    b: {
      name: bYou ? 'You' : t.sideBName,
      you: bYou,
      gets: assetsWithValues(t.sent, sentValues),
      initialGrade: null,
      initialLabel: 'Then',
      initialWhy: noThen,
      grade: graded ? graded.partnerLetter : null,
      gradeWhy: nowWhy,
    },
    extraSides: 0,
    status: { label: 'Completed · on Sleeper', tone: 'good' },
    mine: aYou || bYou,
    direction: aYou || bYou ? 'done' : null,
    why: graded ? gradeReasons(graded, aYou ? 'You' : t.sideAName, bYou ? 'You' : t.sideBName) : null,
  }
}

/** The platform transaction a log row stands for, whichever feed produced it. */
function transactionKey(rowId: string): string {
  return rowId.split(':').at(-1) ?? rowId
}

function GradeTile({ letter, why, size = 'md' }: { letter: GradeLetter | null; why: string | null; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'h-6 w-6 text-[12px] rounded-md' : 'h-7 w-7 text-[14px] rounded-lg'
  if (!letter) {
    return (
      <span className="inline-flex items-center gap-1.5" title={why ?? undefined}>
        <span className={`inline-flex items-center justify-center border border-[var(--line2)] bg-[var(--surface2)] font-black text-[var(--muted)] ${dim}`}>
          —
        </span>
        {why ? <span className="text-[11px] leading-tight text-[var(--muted)]">{why}</span> : null}
      </span>
    )
  }
  const tone = GRADE_TONE[letter] ?? GRADE_TONE.C!
  return (
    <span title={why ?? undefined} className={`inline-flex items-center justify-center border font-black ${dim} ${tone.text} ${tone.box}`}>
      {letter}
    </span>
  )
}

/** Why a completed trade graded the way it did — THE grade's own sentences, full width under the row. */
function GradeWhy({ lines }: { lines: string[] | null | undefined }) {
  if (!lines || lines.length === 0) return null
  return (
    <ul className="col-span-full flex flex-col gap-0.5 rounded-lg bg-[var(--surface2)] px-3 py-2" aria-label="Why it graded this way">
      {lines.map((line, i) => (
        <li key={line} className={`text-[11px] leading-snug ${i === 0 ? 'font-semibold text-[var(--text2)]' : 'text-[var(--muted)]'}`}>
          {line}
        </li>
      ))}
    </ul>
  )
}

function StatusChip({ status }: { status: LogRow['status'] }) {
  const dynastyEra = useContext(DynastyEraContext)
  const tone = dynastyEra && status.tone === 'violet' ? DYNASTY_STATUS_TONE : STATUS_TONE[status.tone]
  return (
    <span className={`whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.06em] ${tone}`}>
      {status.label}
    </span>
  )
}

function YouPill() {
  return (
    <span className="rounded border border-[var(--line2)] bg-[var(--accent-soft)] px-1 py-px font-mono text-[11px] font-bold tracking-[0.08em] text-[var(--accent)]">
      YOU
    </span>
  )
}


/* ── Pending trade card ───────────────────────────────────────────────────
 *
 * Reads like the provider's own proposal card — proposer first, each
 * manager's assets stacked under their name — with the AllFantasy read on top:
 * what each asset is worth, the projected grade for each side, and which way
 * the deal tilts. That read comes from the existing analyzer and is the whole
 * reason to open this here rather than on the provider.
 *
 * ⚠ THE READ IS OPTIONAL, THE OFFER IS NOT. If the analyzer cannot price the
 * deal (an IDP-only offer, a pick the label did not parse, an outage) the card
 * still shows the trade exactly as proposed and says the read is missing. It
 * never invents a value, and never shows a C that means "no signal".
 */

type AnalyzeAsset =
  | { kind: 'player'; name: string }
  | { kind: 'pick'; year: number; round: number; label: string }
  | { kind: 'faab'; amount: number }

/**
 * Back into the analyzer's vocabulary from display strings.
 *
 * Structured provider offers never come through here (they carry year, round
 * and amount). Native AllFantasy proposals reach the panel as `{ label,
 * sublabel }`, so a pick or a FAAB line has to be read off its label — and a
 * label that does not parse is DROPPED and named, never guessed. A deal
 * analysed short one piece is a different deal, and the card says so.
 */
export function toAnalyzeAssets(
  assets: Array<{ label: string; sublabel: string | null }>,
): { assets: AnalyzeAsset[]; dropped: string[] } {
  const out: AnalyzeAsset[] = []
  const dropped: string[] = []
  for (const a of assets) {
    const label = a.label.trim()
    const sub = (a.sublabel ?? '').trim().toLowerCase()
    const faab = /(?:\$\s*(\d+))|(?:(\d+)\s*faab)/i.exec(label)
    if (faab || sub === 'faab') {
      const amount = Number(faab?.[1] ?? faab?.[2])
      if (Number.isFinite(amount) && amount > 0) out.push({ kind: 'faab', amount })
      else dropped.push(label)
      continue
    }
    const year = /\b(20\d{2})\b/.exec(label)
    const looksLikePick = Boolean(year) || sub === 'draft pick' || /\bpick\b/i.test(label)
    if (looksLikePick) {
      const rest = year ? label.replace(year[0], ' ') : label
      const round =
        /\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:round|rd\b)/i.exec(rest) ??
        /\bround\s*(\d{1,2})\b/i.exec(rest) ??
        /\bR(\d{1,2})\b/i.exec(rest) ??
        /\b(\d{1,2})(?:st|nd|rd|th)\b/i.exec(rest)
      const y = year ? Number(year[1]) : NaN
      const r = round ? Number(round[1]) : NaN
      if (Number.isFinite(y) && Number.isFinite(r) && r >= 1 && r <= 20) {
        out.push({ kind: 'pick', year: y, round: r, label })
      } else {
        dropped.push(label)
      }
      continue
    }
    out.push({ kind: 'player', name: label })
  }
  return { assets: out, dropped }
}

type PendingVerdict =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'skipped'; why: string }
  | {
      kind: 'ok'
      fairnessScore: number | null
      fairnessLabel: string
      confidenceLabel: string | null
      degraded: boolean
      /** Letter for the side that SENDS `give` (the viewer, or the proposer), and its mirror. */
      giveGrade: GradeLetter | null
      getGrade: GradeLetter | null
      giveTotal: number | null
      getTotal: number | null
      /** Market value by lower-cased player name, null when the feed could not price one. */
      values: Record<string, number | null>
      dropped: string[]
    }

/**
 * THE grade for an open offer, as the card draws it.
 *
 * 🛑 THE CARD NO LONGER GRADES ANYTHING ITSELF (2026-09-24). It used to pick one of three sources —
 * the canonical evaluation with `(recv−given)/recv`, a native decision with `(get−give)/get` and its
 * non-mirror inverse, or a fresh `/api/trade-value/analyze` call per card (an LLM call each, capped
 * at six) — so one offer could carry a different letter here than in the Trade Center or the
 * inbox. The server now grades every open offer with the one grader and this only reshapes it.
 *
 * Per-asset values are matched by name, then pick year + round, and only then by POSITION — the
 * grader prices the sides in the order the row lists them, and a pricer's canonical spelling
 * ("Kenneth Walker III") need not match the label on the card, so position still settles what
 * names cannot. It no longer overrides a name that matches outright (2026-10-01).
 */
export function pendingVerdictFromGrade(
  grade: TradeGradeView | null | undefined,
  giveNames: readonly string[],
  getNames: readonly string[],
): PendingVerdict | undefined {
  if (!grade) return undefined
  if (!grade.graded) return { kind: 'skipped', why: grade.reason }
  const values: Record<string, number | null> = {}
  /*
   * Name, then pick year + round, then place (`assetValues`) — place stays the fallback for a
   * pricer's canonical spelling, but no longer decides a pick or a name that matches outright.
   */
  const giveValues = assetValues(giveNames.map((label) => ({ label })), grade.lines, 'give')
  const getValues = assetValues(getNames.map((label) => ({ label })), grade.lines, 'get')
  giveNames.forEach((n, i) => { values[n.toLowerCase()] = giveValues[i] ?? null })
  getNames.forEach((n, i) => { values[n.toLowerCase()] = getValues[i] ?? null })
  return {
    kind: 'ok',
    fairnessScore: null,
    fairnessLabel: grade.label,
    confidenceLabel: `Graded on league value · ${grade.basis}`,
    degraded: false,
    giveGrade: grade.letter,
    getGrade: grade.partnerLetter,
    giveTotal: grade.giveValue,
    getTotal: grade.getValue,
    values,
    dropped: [],
  }
}

/** One asset as the card draws it, whichever shape it arrived in. */
type CardAsset = {
  key: string
  name: string
  meta: string | null
  kind: 'player' | 'pick' | 'faab'
  sleeperId: string | null
  team: string | null
  headshotUrl: string | null
  teamLogoUrl: string | null
}

function cardAssetsFromPanel(assets: LeagueTradeHistoryItem['sent']): CardAsset[] {
  return assets.map((a) => {
    const sub = (a.sublabel ?? '').trim()
    const { assets: parsed } = toAnalyzeAssets([{ label: a.label, sublabel: a.sublabel }])
    const kind = parsed[0]?.kind ?? 'player'
    /* Provider rows carry the Sleeper id in front of the index; native rows carry a row id. */
    const idHead = a.id.split(':')[0] ?? ''
    const sleeperId = a.playerId ?? (/^\d{2,}$/.test(idHead) ? idHead : null)
    const team = a.team ?? (kind === 'player' ? (sub.split(/[·-]/).map((x) => x.trim()).find((x) => /^[A-Z]{2,4}$/.test(x)) ?? null) : null)
    return { key: a.id, name: a.label, meta: sub && sub.toLowerCase() !== 'draft pick' ? sub : null, kind, sleeperId, team, headshotUrl: a.headshotUrl, teamLogoUrl: a.teamLogoUrl ?? null }
  })
}

function cardAssetsFromOffer(assets: BuilderOfferAsset[], prefix: string): CardAsset[] {
  return assets.map((a, i) => ({
    key: `${prefix}-${i}`,
    name: a.name,
    meta: a.faabAmount != null ? 'FAAB' : a.isPick ? null : [a.position, a.team].filter(Boolean).join(' - ') || null,
    kind: a.faabAmount != null ? 'faab' : a.isPick ? 'pick' : 'player',
    sleeperId: a.playerId,
    team: a.team,
    headshotUrl: null,
    teamLogoUrl: null,
  }))
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0] ?? '?').slice(0, 2).toUpperCase()
  return ((parts[0]?.[0] ?? '') + (parts[parts.length - 1]?.[0] ?? '')).toUpperCase()
}

function AssetAvatar({ a, sport }: { a: CardAsset; sport: string }) {
  if (a.kind === 'pick') {
    return (
      <span className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-[#8f97bd]/20 font-mono text-[11px] font-black tracking-[0.06em] text-[#c3c9e6]">
        PICK
      </span>
    )
  }
  if (a.kind === 'faab') {
    return (
      <span className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-[#34d399]/15 font-mono text-[12px] font-black text-[#34d399]">
        $
      </span>
    )
  }
  if (a.headshotUrl) {
    return <PlayerHeadshot src={a.headshotUrl} alt={a.name} size={32} />
  }
  if (a.sleeperId) {
    return <PlayerImage sleeperId={a.sleeperId} sport={sport} name={a.name} size={32} variant="round" />
  }
  return (
    <span className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-full border border-[var(--line2)] bg-[var(--surface2)] text-[11px] font-bold text-[var(--muted)]">
      {initialsOf(a.name)}
    </span>
  )
}

function money(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString() : '—'
}

function ManagerBlock({
  name,
  isYou,
  assets,
  values,
  total,
  grade,
  sport,
  avatarUrl,
  gradeReason,
  verb = 'gets',
}: {
  name: string
  isYou: boolean
  assets: CardAsset[]
  values: Record<string, number | null> | null
  total: number | null | undefined
  grade: GradeLetter | null | undefined
  sport: string
  avatarUrl?: string | null
  gradeReason?: string | null
  /** What the listed assets are to this manager: what they get (the default) or, on a legacy multi-team row, send. */
  verb?: 'gets' | 'sends'
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        {avatarUrl ? <PlayerHeadshot src={avatarUrl} alt={name} size={24} /> : (
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-black text-[var(--accent)]">{initialsOf(name)}</span>
        )}
        <span className="text-[13px] font-extrabold text-[var(--text)]">{name}</span>
        {isYou ? <YouPill /> : null}
        <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>{verb}</span>
        <span className="flex-1" />
        {grade ? <GradeTile letter={grade} why={null} size="sm" /> : null}
        {values ? <span className="font-mono text-[11px] font-bold text-[var(--text2)]">{money(total)}</span> : null}
      </div>
      {assets.length === 0 ? (
        <p className="pl-8 text-[11.5px] italic text-[var(--muted)]">Nothing</p>
      ) : (
        assets.map((a) => {
          const v = values && a.kind === 'player' ? values[a.name.toLowerCase()] : undefined
          return (
            <div key={a.key} className="flex items-center gap-2.5 rounded-lg border border-[var(--line2)] bg-[var(--surface2)] px-2.5 py-2">
              <AssetAvatar a={a} sport={sport} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-bold leading-tight text-[var(--text)]">{a.name}</p>
                {a.meta ? <p className="font-mono text-[11px] text-[var(--muted)]">{a.meta}</p> : null}
              </div>
              {a.kind === 'player' && a.team ? <TeamLogo teamAbbr={a.team} sport={sport} logoUrl={a.teamLogoUrl} size={21} /> : null}
              {values ? (
                <span className={`font-mono text-[11.5px] font-bold ${v == null ? 'text-[var(--muted)]' : 'text-[var(--text2)]'}`}>
                  {a.kind === 'player' ? money(v) : '—'}
                </span>
              ) : null}
            </div>
          )
        })
      )}
      {gradeReason ? <p className="pl-8 text-[11px] leading-snug text-[var(--muted)]">{gradeReason}</p> : null}
    </div>
  )
}

export function PendingTradeCard(props: {
  trade: LeagueTradeHistoryItem
  /** The AllFantasy league id — set where a commissioner may review the trade (design step 6). */
  leagueId?: string
  offer: BuilderOffer | null
  verdict: PendingVerdict | undefined
  sport: string
  tradeCenterHref: string
  providerUrl: string | null
  canAct: boolean
  busy: boolean
  onAccept: () => void
  onReject: () => void
  onCancel: () => void
  onApprove: () => void
  onVeto: () => void
}) {
  const { trade: t, offer, verdict } = props
  const onSleeper = t.status?.startsWith('pending_on_') === true
  const providerName = t.status === 'pending_on_yahoo' ? 'Yahoo' : t.status === 'pending_on_espn' ? 'ESPN' : 'Sleeper'
  const review = t.status === 'awaiting_commissioner'
  const dynastyEra = useContext(DynastyEraContext)
  const commissionerView = t.direction === 'complete'
  const receiptParticipantLabel = (index: number) => {
    if (commissionerView) return index === 0 ? 'Proposer' : `Team ${index + 1}`
    if (t.direction === 'outgoing') return index === 0 ? 'You' : index === 1 ? t.partnerName : `Team ${index + 1}`
    return index === 0 ? t.partnerName : index === 1 ? 'You' : `Team ${index + 1}`
  }

  /*
   * Each block lists what that manager GETS (2026-10-01), under the letter graded for them — the
   * KeepTradeCut "Team 1 gets…" reading. `sent` left the viewer's roster, so it is what the partner
   * gets; `received` is what the viewer gets. Proposer goes first, like the provider's card.
   */
  const youAssets = offer ? cardAssetsFromOffer(offer.get, 'k') : cardAssetsFromPanel(t.received)
  const themAssets = offer ? cardAssetsFromOffer(offer.give, 'g') : cardAssetsFromPanel(t.sent)
  /*
   * A participant's own `received`, or — on a two-team row without it — the other side's assets. A
   * three-team row without `received` cannot say who got what, so that card keeps the old "sends"
   * framing whole rather than print "gets: Nothing" under every manager.
   */
  const sides = t.participantSides ?? []
  const framing: 'gets' | 'sends' = sides.length > 2 && !sides.every((side) => side.received) ? 'sends' : 'gets'
  const participantGets = (side: NonNullable<LeagueTradeHistoryItem['participantSides']>[number]) =>
    framing === 'sends'
      ? side.assets
      : side.received ?? sides.find((other) => other.rosterId !== side.rosterId)?.assets ?? []

  const you = { name: commissionerView ? (t.proposerName ?? 'Proposer') : 'You', isYou: !commissionerView, assets: youAssets, avatarUrl: t.viewerAvatarUrl ?? t.proposerAvatarUrl ?? null, viewerSide: true }
  const them = { name: t.partnerName, isYou: false, assets: themAssets, avatarUrl: t.partnerAvatarUrl ?? null, viewerSide: false }
  const proposerFirst = t.participantSides?.length
    ? t.participantSides.map((side) => ({
        name: side.name,
        isYou: side.isViewer,
        assets: cardAssetsFromPanel(participantGets(side)),
        avatarUrl: side.avatarUrl,
        viewerSide: side.isViewer,
        rosterId: side.rosterId,
        gradeReason: side.reason,
      }))
    : commissionerView
    ? [
        { ...you, name: t.proposerName ?? 'Proposer', avatarUrl: t.proposerAvatarUrl ?? null },
        { ...them, name: t.receiverName ?? 'Receiving team', avatarUrl: t.receiverAvatarUrl ?? null },
      ]
    : t.direction === 'outgoing' ? [you, them] : [them, you]

  const ok = verdict?.kind === 'ok' ? verdict : null
  const values = ok ? ok.values : null
  /*
   * `gradedSide` is the side the grade was taken from: the viewer's when they are in the deal, the
   * proposer's (listed first) when a commissioner is looking at someone else's.
   */
  const gradeFor = (gradedSide: boolean) => (ok ? (gradedSide ? ok.giveGrade : ok.getGrade) : null)
  // A "gets" block totals the value coming in (the graded side's `get`); a "sends" block, going out.
  const totalFor = (gradedSide: boolean) =>
    ok ? ((gradedSide === (framing === 'gets')) ? ok.getTotal : ok.giveTotal) : null

  const role = onSleeper
    ? { label: `On ${providerName} · read-only`, cls: 'bg-[#1f2a4d] text-[#9fd4ff]' }
    : review
      ? { label: 'Commissioner review', cls: dynastyEra ? 'dyd-review-chip' : 'bg-violet-400/15 text-violet-200' }
      : t.direction === 'outgoing'
        ? { label: 'Your offer', cls: 'bg-[var(--surface2)] text-[var(--text2)]' }
        : { label: 'Offer to you', cls: 'bg-amber-400/15 text-amber-200' }
  const border = onSleeper ? 'border-[var(--line2)]' : review ? (dynastyEra ? 'dyd-review-border' : 'border-violet-400/35') : t.direction === 'outgoing' ? 'border-[var(--line2)]' : 'border-amber-400/40'

  const deal = sentenceOfTrade(t, { you: 'You', otherTeam: 'the other team' })

  return (
    <article className={`flex flex-col gap-3 rounded-2xl border bg-[var(--surface)] p-3.5 ${border}`} data-testid="pending-trade-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]" aria-hidden>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3l4 4-4 4" /><path d="M3 7h18" /><path d="M7 21l-4-4 4-4" /><path d="M21 17H3" /></svg>
          </span>
          <div>
            {deal.moves.length ? <TradeSentence {...deal} testId="pending-trade-headline" /> : (
              /* An older 3-team row says who sent what but not who gets it: name the team, never guess the rest. */
              <p className="text-[13px] font-extrabold leading-tight text-[var(--text)]" data-testid="pending-trade-headline">{t.proposerName ?? t.partnerName} has proposed a trade</p>
            )}
            <p className="mt-0.5 text-[11px] text-[var(--muted)]">
              {whenLabel(t.timestamp)}
              {review ? ' · awaiting the commissioner' : ''}
            </p>
          </div>
        </div>
        <span className={`whitespace-nowrap rounded px-1.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.08em] ${role.cls}`}>
          {role.label}
        </span>
      </div>

      <div className="flex flex-col gap-3">
        {proposerFirst.map((side, index) => {
          const rosterId = 'rosterId' in side ? side.rosterId : null
          const frozen = rosterId
            ? t.decisionReceipt?.participantDecisions.find((participant) => participant.rosterId === rosterId) ?? null
            : t.decisionReceipt?.participantDecisions[index] ?? null
          const gradedSide = t.leagueGradeSide === 'proposer' && rosterId ? index === 0 : side.viewerSide
          // With 3 or more teams there is no other side to mirror: each team carries its own grade.
          const own = proposerFirst.length > 2 ? gradeOfTeam(t.dealGrades, rosterId) : null
          return (
          <ManagerBlock
            key={side.name}
            name={side.name}
            isYou={side.isYou}
            assets={side.assets}
            values={values}
            total={totalFor(gradedSide)}
            /*
             * THE grade only. A proposal receipt's letter is frozen evidence from the moment the
             * offer was made, on the receipt's own arithmetic; it is shown in the receipt below,
             * labelled "at proposal", and never stands in for the grade on the card.
             */
            grade={own?.graded ? own.letter : proposerFirst.length > 2 ? null : gradeFor(gradedSide)}
            sport={props.sport}
            avatarUrl={side.avatarUrl}
            verb={framing}
            gradeReason={(own?.graded ? own.standingNotes?.you : null) ?? ('gradeReason' in side ? side.gradeReason : null) ?? frozen?.reason ?? null}
          />
          )
        })}
      </div>
      {t.dropNote ? (
        <p className="text-[12px] font-semibold text-[var(--text2)]" data-testid="pending-trade-drop">{t.dropNote}</p>
      ) : null}

      {/* ── The AllFantasy read ──────────────────────────────────────── */}
      <div className="rounded-xl border border-[#22d3ee]/25 bg-[#22d3ee]/[0.06] px-3 py-2.5">
        {t.decisionReceipt ? (
          <div className="mb-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em]">
            <span className={t.decisionReceipt.completeness === 'complete'
              ? 'rounded bg-emerald-400/15 px-1.5 py-1 text-emerald-200'
              : 'rounded bg-amber-400/15 px-1.5 py-1 text-amber-200'}>
              {t.decisionReceipt.completeness === 'complete' ? 'Verified league receipt' : 'Partial league receipt'}
            </span>
            <span className="text-[var(--muted)]">{t.decisionReceipt.format.replaceAll('_', ' ')}</span>
            {t.decisionReceipt.outcomeVerified && typeof t.decisionReceipt.deltaPct === 'number' ? (
              <span className="text-[#67e4f7]">
                {t.decisionReceipt.outcomeMetric === 'survival' ? 'Survival' : 'Playoff'} {t.decisionReceipt.deltaPct >= 0 ? '+' : ''}{t.decisionReceipt.deltaPct.toFixed(1)}%
              </span>
            ) : null}
            {t.decisionReceipt.valueSource ? <span className="normal-case tracking-normal text-[var(--muted)]">Values: {t.decisionReceipt.valueSource}</span> : null}
            {t.decisionReceipt.participantOutcomes.map((outcome, index) => (
              <span key={outcome.rosterId} className="normal-case tracking-normal text-[var(--muted)]">
                {receiptParticipantLabel(index)}: {outcome.deltaPct >= 0 ? '+' : ''}{outcome.deltaPct.toFixed(1)}%
              </span>
            ))}
          </div>
        ) : null}
        {t.decisionReceipt?.fairness ? (
          <p className="mb-2 text-[12px] font-semibold text-[var(--text2)]" data-testid="trade-receipt-fairness">
            {t.decisionReceipt.fairness.label} at proposal
          </p>
        ) : null}
        {t.decisionReceipt?.participantDecisions.length ? (
          <div className="mb-2 space-y-1.5">
            {t.decisionReceipt.participantDecisions.map((participant, index) => (
              <p key={participant.rosterId} className="text-[11px] leading-snug text-[var(--muted)]">
                <strong className="text-[var(--muted)]">{receiptParticipantLabel(index)}{participant.grade ? ` · ${participant.grade} at proposal` : ''}:</strong>{' '}{participant.reason}
              </p>
            ))}
          </div>
        ) : null}
        {t.decisionRecommendation ? (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-[#22d3ee]/20 bg-[var(--surface2)] px-2.5 py-2">
            <span className="rounded bg-[#22d3ee]/15 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-[#67e4f7]">
              {t.decisionAction ?? 'review'}
            </span>
            <p className="text-[11.5px] leading-snug text-[var(--muted)]">
              {t.decisionRecommendation}
              {typeof t.decisionCoveragePct === 'number' ? ` · ${t.decisionCoveragePct}% asset coverage` : ''}
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`${EYEBROW} text-[11px] text-[#67e4f7]`}>AF read</span>
          {!verdict || verdict.kind === 'loading' ? (
            <span className="text-[11.5px] text-[var(--muted)]">Pricing this deal…</span>
          ) : verdict.kind === 'failed' ? (
            <span className="text-[11.5px] text-[var(--muted)]">Couldn&rsquo;t price this one just now — the offer above is exactly as proposed.</span>
          ) : verdict.kind === 'skipped' ? (
            <span className="text-[11.5px] text-[var(--muted)]">{verdict.why}</span>
          ) : (
            <>
              <span className="text-[12.5px] font-bold text-[var(--text)]">{verdict.fairnessLabel}</span>
              {verdict.fairnessScore != null ? (
                <span className="font-mono text-[11px] font-bold text-[#67e4f7]">{Math.round(verdict.fairnessScore)}/100</span>
              ) : null}
              {verdict.confidenceLabel ? <span className="text-[11px] text-[var(--muted)]">{verdict.confidenceLabel}</span> : null}
            </>
          )}
        </div>
        {ok && ok.degraded ? (
          <p className="mt-1.5 text-[11px] leading-snug text-[#ffd7de]">
            We could not price enough of this deal to stand behind a verdict — an even-looking read here means no signal, not a fair trade.
          </p>
        ) : null}
        {ok && ok.dropped.length > 0 ? (
          <p className="mt-1.5 text-[11px] leading-snug text-[var(--muted)]">
            Priced without {ok.dropped.join(', ')} — could not be read as a pick or player, so the read is short that piece.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onSleeper ? (
          <>
            {props.providerUrl ? (
              <a
                href={props.providerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-[#22d3ee]/30 bg-[#22d3ee]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#67e4f7]"
              >
                Act on it in {providerName}
              </a>
            ) : null}
            <Link href={props.tradeCenterHref} className="rounded-lg border border-[var(--line2)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--muted)]">
              Load into builder
            </Link>
          </>
        ) : props.canAct && review ? (
          <>
            {/* The commissioner review — flags computed in code, advice only; the buttons log what it said. */}
            {t.viewerIsCommissioner && props.leagueId ? (
              <div className="basis-full">
                <TradeReviewPanel leagueId={props.leagueId} tradeId={t.id} kind="af" />
              </div>
            ) : null}
            <button type="button" disabled={props.busy} onClick={props.onApprove} className="rounded-lg border border-emerald-400/40 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 disabled:opacity-50" data-testid="trade-action-commissioner-approve">
              Approve
            </button>
            <button type="button" disabled={props.busy} onClick={props.onVeto} className="rounded-lg border border-rose-400/40 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 disabled:opacity-50" data-testid="trade-action-commissioner-veto">
              Veto
            </button>
          </>
        ) : props.canAct && t.viewerIsReceiver && t.status === 'pending' ? (
          <>
            <button type="button" disabled={props.busy} onClick={props.onAccept} className="rounded-lg border border-emerald-400/40 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 disabled:opacity-50" data-testid="trade-action-accept">
              Accept
            </button>
            <button type="button" disabled={props.busy} onClick={props.onReject} className="rounded-lg border border-rose-400/40 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 disabled:opacity-50" data-testid="trade-action-reject">
              Reject
            </button>
          </>
        ) : props.canAct && t.viewerIsProposer && t.status === 'pending' ? (
          <button type="button" disabled={props.busy} onClick={props.onCancel} className="rounded-lg border border-[var(--line2)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--muted)] disabled:opacity-50" data-testid="trade-action-cancel">
            Cancel offer
          </button>
        ) : (
          <StatusChip status={statusOf(t)} />
        )}
        <Link href={props.tradeCenterHref} className="ml-auto text-[11px] font-semibold text-[#67e4f7] hover:text-[#9beefb]">
          Open in Trade Center →
        </Link>
      </div>
    </article>
  )
}


export function TradesTab({ league, teams }: TradesTabProps) {
  // Only the reverse dialog's fallback team names read the language here; the tab's own copy is English.
  const { t: tLang } = useOptionalLanguage()
  const sport = normalizeToSupportedSport(league.sport) ?? 'NFL'
  const dynastyEra = usesDynastyBackground(league)
  // Non-null only for imported (SHADOW) leagues, where a trade built here never reaches the
  // partner on their own platform. Drives every "Propose"→"Build a shadow trade" relabel.
  const tradeShadowNotice = useMemo(() => shadowDisclosure({ platform: league.platform, settings: league.settings ?? null }), [league.platform, league.settings])
  const [tradeBlock, setTradeBlock] = useState<LeagueTradeBlockPanelItem[]>([])
  const [tradeBlockNote, setTradeBlockNote] = useState<string | null>(null)
  const [tradeBlockReadable, setTradeBlockReadable] = useState(true)
  const [activeTrades, setActiveTrades] = useState<LeagueTradeHistoryItem[]>([])
  const [historyTrades, setHistoryTrades] = useState<LeagueTradeHistoryItem[]>([])
  /* null: not read, or the read failed — distinct from a league with no completed trades. */
  const [importedHistory, setImportedHistory] = useState<ImportedHistoryRow[] | null>(null)
  const [executedTrades, setExecutedTrades] = useState<LeagueTradeHistoryItem[]>([])
  /** Pending trades proposed ON the provider (Sleeper). Read-only in AllFantasy. */
  const [providerPending, setProviderPending] = useState(0)
  const [providerUrl, setProviderUrl] = useState<string | null>(null)
  const [pendingScan, setPendingScan] = useState<PanelResponse['pending'] | null>(null)
  const [leagueTypeInfo, setLeagueTypeInfo] = useState<LeagueTypeBasis | null>(null)
  const [pendingOffers, setPendingOffers] = useState<BuilderOffer[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [watch, setWatch] = useState<Set<string>>(() => readWatchSet(league.id))
  const [proposeOpen, setProposeOpen] = useState(false)
  /** Set when the trade window is opened from the Propose grid: that manager and player, preselected. */
  const [proposeFor, setProposeFor] = useState<{ rosterId: string; playerId: string } | null>(null)
  const tradeBlockPlayerIds = useMemo(() => new Set(tradeBlock.map((t) => t.playerId)), [tradeBlock])
  const [actionBusyId, setActionBusyId] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [reversing, setReversing] = useState<LeagueTradeHistoryItem | null>(null)
  const [yourTab, setYourTab] = useState<YourTab>('active')
  const [logFilter, setLogFilter] = useState<LogFilter>('all')
  const [seasonFilter, setSeasonFilter] = useState('all')
  const [onlyMine, setOnlyMine] = useState(false)

  const persistWatch = useCallback(
    (next: Set<string>) => {
      setWatch(next)
      try {
        window.localStorage.setItem(watchStorageKey(league.id), JSON.stringify([...next]))
      } catch {
        /* ignore */
      }
    },
    [league.id],
  )

  const toggleWatch = useCallback(
    (playerId: string) => {
      const next = new Set(watch)
      if (next.has(playerId)) next.delete(playerId)
      else next.add(playerId)
      persistWatch(next)
    },
    [watch, persistWatch],
  )

  // The AF crest: league-wide interest (marks + anonymous counts) once the interest table exists;
  // until then, and if that read fails, the per-browser watch set above.
  const interest = useTradeInterest(league.id)
  const interestMarks = interest.available ? interest.mine : watch
  const toggleInterest = interest.available ? interest.toggle : toggleWatch

  const load = useCallback(async (opts?: { background?: boolean }) => {
    const background = opts?.background === true
    if (!background) {
      setLoading(true)
      setErr(null)
    }
    try {
      /*
       * The graded history is asked for on a full load only: it grades up to sixty trades, and the
       * once-a-minute background refresh exists to see new OFFERS. A background read that omits it
       * leaves the last history on screen (see below).
       */
      const res = await fetch(`/api/league/trades-panel?leagueId=${encodeURIComponent(league.id)}${background ? '' : '&history=1'}`, {
        credentials: 'include',
        cache: 'no-store',
      })
      const data = (await res.json().catch(() => null)) as PanelResponse | null
      if (!res.ok) {
        // ⚠ A failed BACKGROUND read keeps the screen: one blip must not empty every list.
        if (background) return
        setErr('Could not load trades.')
        setTradeBlock([])
        setTradeBlockNote(null)
        setTradeBlockReadable(true)
        setActiveTrades([])
        setHistoryTrades([])
        setExecutedTrades([])
        setProviderPending(0)
        setProviderUrl(null)
        setPendingScan(null)
        setPendingOffers([])
        return
      }
      setTradeBlock(Array.isArray(data?.tradeBlock) ? data.tradeBlock : [])
      setTradeBlockNote(typeof data?.tradeBlockNote === 'string' ? data.tradeBlockNote : null)
      setTradeBlockReadable(data?.tradeBlockReadable !== false)
      setActiveTrades(Array.isArray(data?.activeTrades) ? (data.activeTrades as LeagueTradeHistoryItem[]) : [])
      setHistoryTrades(Array.isArray(data?.historyTrades) ? (data.historyTrades as LeagueTradeHistoryItem[]) : [])
      if (data?.importedHistory && typeof data.importedHistory === 'object') {
        setImportedHistory(data.importedHistory.available && Array.isArray(data.importedHistory.rows) ? data.importedHistory.rows : null)
      }
      setExecutedTrades(Array.isArray(data?.executedTrades) ? (data.executedTrades as LeagueTradeHistoryItem[]) : [])
      setProviderPending(typeof data?.providerPendingCount === 'number' ? data.providerPendingCount : 0)
      setProviderUrl(typeof data?.providerLeagueUrl === 'string' ? data.providerLeagueUrl : null)
      setPendingScan(data?.pending && typeof data.pending === 'object' ? data.pending : null)
      setLeagueTypeInfo(data?.leagueType && typeof data.leagueType === 'object' ? data.leagueType : null)
      setPendingOffers(Array.isArray(data?.pendingOffers) ? data.pendingOffers : [])
    } catch {
      if (background) return
      setErr('Could not load trades.')
      setTradeBlock([])
      setTradeBlockNote(null)
      setTradeBlockReadable(true)
      setActiveTrades([])
      setHistoryTrades([])
      setExecutedTrades([])
      setProviderPending(0)
      setProviderUrl(null)
      setPendingScan(null)
      setPendingOffers([])
    } finally {
      if (!background) setLoading(false)
    }
  }, [league.id])

  useEffect(() => {
    void load()
  }, [load])

  /*
   * A trade email or push often arrives while the app is already open in the
   * background. Mobile webviews do not remount this tab when the user returns,
   * so the original load would remain on screen indefinitely. Reconcile both
   * pending requests and completed approvals whenever the window regains focus
   * or the document becomes visible again.
   *
   * And while the tab stays OPEN, the offers re-read once a minute (2026-09-25): an offer sent
   * while the manager is looking at this tab used to wait for them to leave and come back. An
   * accepted offer moves to the panel's own completed list on the same read.
   */
  useVisibleRefresh(() => load({ background: true }))

  const isZombie = String(league.leagueVariant ?? '').toLowerCase() === 'zombie'
  const nflRedraftTradesShell = isNflRedraftCoreDashboardFromUserLeague(league)

  const tradeCenterHref = `/core/trades?league=${encodeURIComponent(league.id)}`

  const runTradeAction = useCallback(
    async (tradeId: string, path: 'accept' | 'reject' | 'cancel') => {
      setActionBusyId(tradeId)
      setActionErr(null)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(league.id)}/trades/${encodeURIComponent(tradeId)}/${path}`, {
          method: 'POST',
        })
        await res.json().catch(() => ({}))
        if (!res.ok) {
          setActionErr(`We could not ${path} this trade. Nothing was changed. Try again.`)
          return
        }
        await load()
      } catch {
        setActionErr(`Failed to ${path} trade.`)
      } finally {
        setActionBusyId(null)
      }
    },
    [league.id, load],
  )

  const runCommissionerDecision = useCallback(
    async (tradeId: string, decision: 'approve' | 'reject') => {
      setActionBusyId(tradeId)
      setActionErr(null)
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(league.id)}/trades/${encodeURIComponent(tradeId)}/commissioner`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The review the commissioner was shown, logged with the decision. Null when there was none.
          body: JSON.stringify({ decision, reviewId: reviewIdFor(tradeId) }),
        })
        await res.json().catch(() => ({}))
        if (!res.ok) {
          setActionErr('We could not save that commissioner decision. Nothing was changed. Try again.')
          return
        }
        await load()
      } catch {
        setActionErr('Failed to record commissioner decision.')
      } finally {
        setActionBusyId(null)
      }
    },
    [league.id, load],
  )

  /* ── Derived views ─────────────────────────────────────────────────── */

  const needsAction = useMemo(
    () =>
      activeTrades.filter(
        (t) =>
          (t.viewerIsReceiver && t.status === 'pending') ||
          (t.viewerIsCommissioner && t.status === 'awaiting_commissioner') ||
          ((t.status === 'pending_on_sleeper' || t.status === 'pending_on_espn') && t.direction === 'incoming'),
      ),
    [activeTrades],
  )


  const offerById = useMemo(() => {
    const m = new Map<string, BuilderOffer>()
    for (const o of pendingOffers) m.set(`${o.provider}:${o.transactionId}`, o)
    return m
  }, [pendingOffers])

  /* THE grade per open offer, carried on the row by the trades panel — nothing is fetched here. */
  const verdictFor = useCallback((t: LeagueTradeHistoryItem): PendingVerdict | undefined => {
    const offer = offerById.get(t.id) ?? null
    const grade = t.leagueGrade ?? offer?.leagueGrade ?? null
    const giveNames = offer ? offer.give.map((a) => a.name) : t.sent.map((a) => a.label)
    const getNames = offer ? offer.get.map((a) => a.name) : t.received.map((a) => a.label)
    return pendingVerdictFromGrade(grade, giveNames, getNames)
  }, [offerById])


  /*
   * An imported league's completed trades (2026-09-27, restored on the one grade — see the header).
   * Two feeds can hold the same trade: this season's live Sleeper read (`historyTrades`) and the graded
   * history (`importedHistory`). One row per transaction, and the HISTORY copy wins — both carry the
   * same letter from the same grader, but only the history copy names both managers and says why.
   */
  const importedLeague = tradeShadowNotice != null
  const completedRows = useMemo<LogRow[]>(() => {
    const live = historyTrades.map(rowFromNativeHistory)
    if (!importedLeague || !importedHistory) return live
    const graded = importedHistory.map(rowFromImportedTimeline)
    const seen = new Set(graded.map((r) => transactionKey(r.id)))
    return [...graded, ...live.filter((r) => !seen.has(transactionKey(r.id)))]
  }, [importedLeague, historyTrades, importedHistory])

  const pendingRows = useMemo<LogRow[]>(() => activeTrades.map(rowFromActive), [activeTrades])

  const allLogRows = useMemo(
    () => [...pendingRows, ...completedRows].sort((x, y) => y.sortKey - x.sortKey),
    [pendingRows, completedRows],
  )
  const seasonOptions = useMemo(() => tradeTimelineSeasons(allLogRows), [allLogRows])
  const logRows = useMemo(() => {
    return allLogRows
      .filter((r) => (logFilter === 'all' ? true : r.kind === logFilter))
      .filter((r) => (seasonFilter === 'all' ? true : r.season === seasonFilter))
      .filter((r) => (onlyMine ? r.mine : true))
  }, [allLogRows, logFilter, seasonFilter, onlyMine])
  const logRowGroups = useMemo(() => groupTradeTimelineBySeason(logRows), [logRows])

  const yourActiveTrades = useMemo(() => activeTrades.filter((t) => t.direction !== 'complete'), [activeTrades])
  const yourActive = useMemo(() => pendingRows.filter((r) => r.mine), [pendingRows])
  const yourCompleted = useMemo(() => completedRows.filter((r) => r.mine), [completedRows])
  const yourCompletedGroups = useMemo(() => groupTradeTimelineBySeason(yourCompleted), [yourCompleted])
  const completedCount = useMemo(() => completedRows.filter((row) => row.kind === 'completed').length, [completedRows])
  const closedCount = completedRows.length - completedCount

  const platformKey = String(league.platform ?? '').toLowerCase()
  const platformMark = PLATFORM_MARK[platformKey] ?? (league.name?.charAt(0).toUpperCase() || '·')
  const platformTone = PLATFORM_TONE[platformKey] ?? 'bg-[var(--surface2)] text-[var(--muted)]'
  const formatLine = [
    league.sport,
    league.leagueType ? String(league.leagueType).replace(/_/g, ' ') : null,
    league.teamCount ? `${league.teamCount} teams` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const deadlineWeek = readSetting(league.settings, ['trade_deadline_week', 'trade_deadline', 'tradeDeadlineWeek'])
  const deadlineChip =
    deadlineWeek == null ? null : deadlineWeek >= 99 ? 'Trades open all season' : `Deadline · week ${deadlineWeek}`

  const nothingAtAll = !loading && !err && activeTrades.length === 0 && completedRows.length === 0

  const proposeAffordance = (
    <button
      type="button"
      onClick={() => setProposeOpen(true)}
      className="rounded-lg bg-[var(--accent)] px-3.5 py-2 text-[12px] font-bold text-[var(--bg)] hover:bg-[var(--accent)]"
      data-testid="trades-tab-propose-trade"
    >
      Build a trade
    </button>
  )

  return (
    <DynastyEraContext.Provider value={dynastyEra}>
    <div className="af-core af-league-transactions flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-5">
      {/* ── Header ───────────────────────────────────────────────────── */}
      <div className="af-transaction-heading flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>
            {league.name} · Trades
          </p>
          <h1 className="text-[22px] font-black tracking-tight text-[var(--text)]">Trade Center</h1>
          <p className="max-w-[62ch] text-[12px] leading-relaxed text-[var(--muted)]">
            Every deal in this league — and the ones with your name on them. Grades are scored against
            this league&rsquo;s own rules, so the same trade grades differently next door.
          </p>
          {/*
            Which rules: the league type, and whether anyone confirmed it. The control lives in the
            /core league header, so the link goes there.
          */}
          <LeagueTypeGradeNote
            basis={leagueTypeInfo}
            confirmHref={`/core?league=${encodeURIComponent(league.id)}#league-type`}
            className="max-w-[62ch]"
          />
        </div>
        <div className="af-transaction-actions flex flex-wrap items-center gap-2">
          {nflRedraftTradesShell ? (
            <button
              type="button"
              onClick={() =>
                openChimmyWithPrompt({
                  leagueId: league.id,
                  source: 'trade',
                  prompt: `Analyze this trade in ${String(league.name ?? 'League')}: describe assets from trade block or your proposal. Include fairness, team need, rest-of-season value, playoff impact, and risk.`,
                })
              }
              className="rounded-xl border border-violet-500/35 bg-violet-500/10 px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-violet-100 hover:bg-violet-500/20"
              data-testid="trades-tab-chimmy-analyze"
            >
              Chimmy trade analysis
            </button>
          ) : null}
            <button
              type="button"
              onClick={() => setProposeOpen(true)}
              className="rounded-xl border border-[var(--line2)] bg-[var(--accent-soft)] px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-[var(--accent)] hover:bg-[var(--accent-soft)]"
              data-testid="trades-tab-propose-trade-header"
            >
              {tradeShadowNotice ? 'Build a Shadow Trade' : 'Propose a Trade'}
            </button>
        </div>
      </div>

      {/* Sleeper never shares an offer before it is accepted — say so, and how to grade one. */}
      {platformKey === 'sleeper' ? <SleeperOffersNotice leagueId={league.id} /> : null}

      {/* ── League context bar ───────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--line2)] bg-[var(--surface)] px-3.5 py-3">
        <span className={`inline-flex h-7 w-7 flex-none items-center justify-center rounded-lg text-[12px] font-black ${platformTone}`} aria-hidden>
          {platformMark}
        </span>
        <span className="text-[14px] font-extrabold text-[var(--text)]">{league.name}</span>
        {formatLine ? (
          <>
            <span className="h-4 w-px bg-white/15" aria-hidden />
            <span className="text-[12px] text-[var(--muted)]">{formatLine}</span>
          </>
        ) : null}
        <span className="flex-1" />
        <span className="font-mono text-[11px] font-bold text-[var(--muted)]">
          {completedRows.length > 0
            ? `${completedCount} completed · ${activeTrades.length} pending${closedCount > 0 ? ` · ${closedCount} closed` : ''}`
            : `${activeTrades.length} pending`}
        </span>
        {deadlineChip ? (
          <span className="rounded-md border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.04em] text-amber-200">
            {deadlineChip}
          </span>
        ) : null}
      </div>

      {isZombie ? <ZombieTradePolicyCard leagueId={league.id} /> : null}
      <TeamTradeBlock key={league.id} leagueId={league.id} />

      {err ? (
        <LeagueSurfaceState
          kind="error"
          title="Trades unavailable"
          description="We could not load this league's trades. Existing offers were not changed."
          actionLabel="Retry trades"
          onAction={() => void load()}
          compact
          testId="league-trades-error"
        />
      ) : null}

      {loading && !err ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--line2)] bg-[var(--surface)] py-12">
          <div className="h-10 w-10 animate-pulse rounded-full bg-white/10" />
          <div className="h-3 w-40 rounded bg-white/10" />
          <p className="text-[12px] text-[var(--muted)]">Reading this league&rsquo;s trades…</p>
        </div>
      ) : null}

      {/* ── Empty ─────────────────────────────────────────────────────── */}
      {nothingAtAll ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--line2)] bg-[var(--surface)] px-6 py-12 text-center">
          <p className="text-[16px] font-extrabold text-[var(--text)]">
            {importedLeague ? 'No open trades right now' : 'No trades in this league yet'}
          </p>
          <p className="max-w-md text-[12.5px] leading-relaxed text-[var(--muted)]">
            {importedLeague
              ? 'Nothing is waiting on anyone. Completed trades are in the Trade Center. Start a deal in the builder, or let the finder pick a partner whose roster shape fits yours.'
              : 'Nothing has been proposed or completed this season. Start a deal in the builder, or let the finder pick a partner whose roster shape fits yours.'}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            {proposeAffordance}
            <Link
              href={tradeCenterHref}
              className="rounded-lg border border-[var(--line2)] px-3.5 py-2 text-[12px] font-bold text-[var(--muted)] hover:border-[var(--line2)]"
            >
              Find a partner
            </Link>
          </div>
        </div>
      ) : null}

      {/* ── Needs your action ────────────────────────────────────────── */}
      {!loading && !err && needsAction.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <div className="af-transaction-block-heading flex items-baseline gap-2">
            <span className={`${EYEBROW} text-[11px] text-amber-300`}>Needs your action</span>
            <span className="h-px flex-1 bg-[var(--surface2)]" aria-hidden />
            <span className="text-[11px] text-[var(--muted)]">
              Offers waiting on you, and reviews waiting on the commissioner
            </span>
          </div>
          {actionErr ? <p className="text-[12px] text-rose-300">{actionErr}</p> : null}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {needsAction.map((t) => (
              <PendingTradeCard
                key={t.id}
                trade={t}
                offer={offerById.get(t.id) ?? null}
                verdict={verdictFor(t)}
                sport={sport}
                leagueId={league.id}
                tradeCenterHref={tradeCenterHref}
                providerUrl={providerUrl}
                canAct={nflRedraftTradesShell}
                busy={actionBusyId === t.id}
                onAccept={() => void runTradeAction(t.id, 'accept')}
                onReject={() => void runTradeAction(t.id, 'reject')}
                onCancel={() => void runTradeAction(t.id, 'cancel')}
                onApprove={() => void runCommissionerDecision(t.id, 'approve')}
                onVeto={() => void runCommissionerDecision(t.id, 'reject')}
              />
            ))}
          </div>
        </section>
      ) : null}


      {/* ── Executed trades (commissioner) ───────────────────────────── */}
      {/*
       * Commissioner-only and native-league-only on the SERVER; the shadow check here is a second line,
       * not the gate. The Reverse control additionally requires the row's own `viewerIsCommissioner`.
       */}
      {!loading && !err && !tradeShadowNotice && executedTrades.length > 0 ? (
        <section className="flex flex-col gap-2.5" data-testid="executed-trades-section">
          <div className="af-transaction-block-heading flex items-baseline gap-2">
            <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>Executed trades</span>
            <span className="h-px flex-1 bg-[var(--surface2)]" aria-hidden />
            <span className="text-[11px] text-[var(--muted)]">Commissioner only · most recent first</span>
          </div>
          <ul className="grid gap-2 md:grid-cols-2">
            {executedTrades.map((t) => {
              const proposer = t.proposerName ?? 'Team A'
              const receiver = t.receiverName ?? 'Team B'
              const participants = t.participantSides?.length ? t.participantSides : null
              return (
                <li
                  key={t.id}
                  className="rounded-lg border border-[var(--line2)] bg-[var(--surface2)] p-3 text-[11px] text-[var(--muted)]"
                  data-testid="executed-trade-row"
                >
                  <p className="font-semibold text-[var(--text)]">
                    {participants ? participants.map((side) => side.name).join(' ⇄ ') : `${proposer} ⇄ ${receiver}`}
                  </p>
                  {participants ? participants.map((side) => (
                    <p key={side.rosterId} className="mt-1 flex items-center gap-1.5 text-[var(--muted)]">
                      {side.avatarUrl ? <PlayerHeadshot src={side.avatarUrl} alt={side.name} size={20} /> : null}
                      <span>{side.name} received {(side.received ?? (participants.length === 2 ? participants.find((other) => other.rosterId !== side.rosterId)?.assets ?? [] : [])).map((asset) => asset.label).join(', ') || '—'}</span>
                    </p>
                  )) : (
                    <>
                      {/* `sent` is the proposer's outgoing assets, so it is what the receiver got. */}
                      <p className="mt-1 text-[var(--muted)]">{proposer} received {t.received.map((a) => a.label).join(', ') || '—'}</p>
                      <p className="text-[var(--muted)]">{receiver} received {t.sent.map((a) => a.label).join(', ') || '—'}</p>
                    </>
                  )}
                  {t.viewerIsCommissioner ? (
                    <button
                      type="button"
                      onClick={() => setReversing(t)}
                      className="mt-2 min-h-[44px] rounded-lg border border-rose-400/40 px-3 text-[11px] font-semibold text-rose-300"
                      data-testid="executed-trade-reverse"
                    >
                      Reverse trade
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {reversing ? (
        <ReverseTradeDialog
          title={`${reversing.proposerName ?? tLang('tradeCenter.reverseDialog.teamA')} ⇄ ${reversing.receiverName ?? tLang('tradeCenter.reverseDialog.teamB')}`}
          preflight={() => previewGenericTradeReversal(league.id, reversing.id)}
          reverse={(reason) => requestGenericTradeReversal(league.id, reversing.id, reason)}
          onClose={() => setReversing(null)}
          onReversed={() => void load()}
        />
      ) : null}

      {/* ── Provider scan honesty ────────────────────────────────────── */}
      {!loading && !err && pendingScan && !pendingScan.scanned ? (
        <p className="text-[11px] text-[var(--muted)]">
          Pending offers on {pendingScan.platform} are not read here
          {pendingScan.reason ? ` — ${pendingScan.reason}` : ''}. Anything waiting there will not show above.
        </p>
      ) : null}
      {!loading && !err && providerPending > 0 && needsAction.every((t) => t.status !== 'pending_on_sleeper') ? (
        <p className="text-[11px] text-[var(--muted)]">
          {providerPending} pending {providerPending === 1 ? 'trade' : 'trades'} from Sleeper are yours to answer there
          {providerUrl ? (
            <>
              {' '}
              —{' '}
              <a href={providerUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-amber-200 underline">
                open in Sleeper
              </a>
            </>
          ) : null}
          .
        </p>
      ) : null}

      {/* ── Your trades ──────────────────────────────────────────────── */}
      {!loading && !err && !nothingAtAll ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>Your trades</span>
            <div className="flex gap-0.5 rounded-lg border border-[var(--line2)] bg-[var(--surface2)] p-0.5">
              {(['active', 'completed'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setYourTab(k)}
                  className={`rounded-md px-2.5 py-1.5 font-mono text-[11px] font-bold ${
                    yourTab === k ? 'bg-[var(--accent)] text-[var(--bg)]' : 'text-[var(--muted)] hover:text-[var(--muted)]'
                  }`}
                >
                  {k === 'active' ? `Active · ${yourActive.length}` : `History · ${yourCompleted.length}`}
                </button>
              ))}
            </div>
            <span className="h-px flex-1 bg-[var(--surface2)]" aria-hidden />
            <span className="text-[11px] text-[var(--muted)]">
              {yourTab === 'active'
                ? 'Offers with your name on them'
                : importedLeague
                  ? 'Each trade keeps its original grade on this league’s values — priced at the time of the trade where a market record covers that date — the same grade as the Trade Center'
                  : 'Realized grades — scored on what each side has produced since'}
            </span>
          </div>
          {yourTab === 'active' ? (
            yourActiveTrades.length === 0 ? (
              <p className="rounded-2xl border border-[var(--line2)] bg-[var(--surface)] px-4 py-6 text-center text-[12px] text-[var(--muted)]">
                Nothing active with your name on it.
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {yourActiveTrades.map((t) => (
                  <PendingTradeCard
                    key={t.id}
                    trade={t}
                    offer={offerById.get(t.id) ?? null}
                    verdict={verdictFor(t)}
                    sport={sport}
                    leagueId={league.id}
                    tradeCenterHref={tradeCenterHref}
                    providerUrl={providerUrl}
                    canAct={nflRedraftTradesShell}
                    busy={actionBusyId === t.id}
                    onAccept={() => void runTradeAction(t.id, 'accept')}
                    onReject={() => void runTradeAction(t.id, 'reject')}
                    onCancel={() => void runTradeAction(t.id, 'cancel')}
                    onApprove={() => void runCommissionerDecision(t.id, 'approve')}
                    onVeto={() => void runCommissionerDecision(t.id, 'reject')}
                  />
                ))}
              </div>
            )
          ) : (
          <div className="overflow-hidden rounded-2xl border border-[var(--line2)] bg-[var(--surface)]">
            {yourCompleted.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12px] text-[var(--muted)]">
                You have not completed a trade in this league.
              </p>
            ) : (
              yourCompletedGroups.map(({ season, items }) => (
                <div key={season} data-testid={`your-trades-season-${season}`}>
                  <div className="border-b border-[var(--line2)] bg-[var(--surface2)] px-4 py-2">
                    <span className={`${EYEBROW} text-[11px] text-[var(--accent)]`}>{season} season</span>
                  </div>
                  {items.map((r) => {
                const youA = r.a.you
                const you = youA ? r.a : r.b
                const them = youA ? r.b : r.a
                return (
                  <div
                    key={r.id}
                    className="grid items-center gap-3 border-b border-[var(--line2)] px-4 py-3 last:border-b-0 md:grid-cols-[110px_1fr_1fr_150px_130px]"
                  >
                    <div className="flex flex-col gap-1">
                      <span className="self-start rounded bg-[var(--surface2)] px-1.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text2)]">
                        Done
                      </span>
                      <span className="font-mono text-[11px] text-[var(--muted)]">{r.when}</span>
                    </div>
                    {/* What each team RECEIVED, yours first — the letters beside are read against these. */}
                    <div className="min-w-0">
                      <p className={`${EYEBROW} text-[11px] text-emerald-300`}>You got</p>
                      <p className="mt-0.5 text-[12px] leading-snug text-[var(--text2)]">{you.gets}</p>
                    </div>
                    <div className="min-w-0">
                      <p className={`${EYEBROW} truncate text-[11px] text-rose-300`}>{them.name} got</p>
                      <p className="mt-0.5 text-[12px] leading-snug text-[var(--text2)]">{them.gets}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1" title="Realized result in the first scored season">
                        <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>{you.initialLabel}</span>
                        <GradeTile letter={you.initialGrade} why={you.gradeWhy} size="sm" />
                      </span>
                      <span className="flex items-center gap-1" title="Realized result through the latest scored season">
                        <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>Now</span>
                        <GradeTile letter={you.grade} why={you.gradeWhy} size="sm" />
                      </span>
                    </div>
                    <div className="md:justify-self-end">
                      <StatusChip status={r.status} />
                    </div>
                    <GradeWhy lines={r.why} />
                  </div>
                )
                  })}
                </div>
              ))
            )}
          </div>
          )}
        </section>
      ) : null}

      {/* ── Completed trades live in the Trade Center (imported leagues) ─ */}
      {!loading && !err && importedLeague ? (
        <section
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--line2)] bg-[var(--surface)] px-4 py-3.5"
          data-testid="league-trade-history-link"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>Completed trades</span>
            <p className="max-w-[62ch] text-[12px] leading-relaxed text-[var(--muted)]">
              {importedHistory
                ? 'The log below grades every completed trade on this league’s values. The Trade Center shows the same grades with player photos and a full breakdown.'
                : 'Every completed trade in this league, graded on this league’s values — the same grade as your trade emails.'}
            </p>
          </div>
          <Link
            href={tradeCenterHref}
            className="rounded-lg border border-[var(--line2)] px-3.5 py-2 text-[12px] font-bold text-[var(--muted)] hover:border-[var(--line2)]"
          >
            Open trade history
          </Link>
        </section>
      ) : null}

      {/* ── League trade log ─────────────────────────────────────────── */}
      {!loading && !err && !nothingAtAll ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>League trade log</span>
            <div className="af-transaction-log-filters flex gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['completed', 'Completed'],
                  ['closed', 'Declined / closed'],
                  ['pending', 'Pending'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setLogFilter(k)}
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] font-bold ${
                    logFilter === k
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--line2)] bg-[var(--surface2)] text-[var(--muted)] hover:border-[var(--line2)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setOnlyMine((v) => !v)}
              aria-pressed={onlyMine}
              className={`flex items-center gap-2 text-[11px] font-bold ${onlyMine ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}
            >
              <span
                className={`relative h-[18px] w-[30px] rounded-full border ${
                  onlyMine ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[var(--line2)] bg-[var(--surface2)]'
                }`}
                aria-hidden
              >
                <span
                  className={`absolute top-[2px] h-3 w-3 rounded-full ${onlyMine ? 'left-[14px] bg-black' : 'left-[2px] bg-white/50'}`}
                />
              </span>
              Only mine
            </button>
            {seasonOptions.length > 0 ? (
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted)]">
                Season
                <select
                  value={seasonFilter}
                  onChange={(event) => setSeasonFilter(event.target.value)}
                  className="min-h-[32px] rounded-md border border-[var(--line2)] bg-[var(--surface2)] px-2 text-[11px] font-bold text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  aria-label="Filter trades by season"
                  data-testid="league-trade-season-filter"
                >
                  <option value="all">All years</option>
                  {seasonOptions.map((season) => (
                    <option key={season} value={season}>{season}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <span className="h-px flex-1 bg-[var(--surface2)]" aria-hidden />
            <span className="text-[11px] text-[var(--muted)]">{logRows.length} shown</span>
          </div>
          <div className="overflow-hidden rounded-2xl border border-[var(--line2)] bg-[var(--surface)]">
            <div className="hidden grid-cols-[56px_1.15fr_1.15fr_140px_120px] gap-3 border-b border-[var(--line2)] px-4 py-2 md:grid">
              {['When', 'Side A gets', 'Side B gets', 'Earlier / now · A and B', 'Status'].map((h, i) => (
                <span key={h} className={`${EYEBROW} text-[11px] text-[var(--muted)] ${i === 4 ? 'text-right' : ''}`}>
                  {h}
                </span>
              ))}
            </div>
            {logRows.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12px] text-[var(--muted)]">No trades match this filter.</p>
            ) : (
              logRowGroups.map(({ season, items }) => (
                <div key={season} data-testid={`league-trade-season-${season}`}>
                  <div className="border-b border-[var(--line2)] bg-[var(--surface2)] px-4 py-2">
                    <span className={`${EYEBROW} text-[11px] text-[var(--accent)]`}>{season} season</span>
                  </div>
                  {items.map((r) => (
                <div
                  key={r.id}
                  className={`grid gap-3 border-b border-[var(--line2)] px-4 py-3 last:border-b-0 md:grid-cols-[56px_1.15fr_1.15fr_140px_120px] md:items-center ${
                    r.mine ? 'bg-[#ff3d81]/[0.035]' : ''
                  }`}
                >
                  <span className="font-mono text-[11px] font-bold text-[var(--muted)]">{r.when}</span>
                  {[r.a, r.b].map((s, i) => (
                    <div key={i} className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {s.avatarUrl ? <PlayerHeadshot src={s.avatarUrl} alt={s.name} size={24} /> : null}
                        <span className="truncate text-[12.5px] font-extrabold text-[var(--text)]">{s.name}</span>
                        {s.you ? <YouPill /> : null}
                        {i === 1 && r.extraSides > 0 ? (
                          <span className="text-[11px] text-[var(--muted)]">+{r.extraSides} more</span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text2)]">{s.gets}</p>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="flex items-center gap-1" title="Side A: first scored season, then current realized result">
                      <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>A {r.a.initialLabel}</span>
                      <GradeTile letter={r.a.initialGrade} why={r.a.initialWhy ?? null} size="sm" />
                      <span className="text-[11px] text-[var(--muted)]">→</span>
                      <GradeTile letter={r.a.grade} why={null} size="sm" />
                    </span>
                    <span className="flex items-center gap-1" title="Side B: first scored season, then current realized result">
                      <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>B {r.b.initialLabel}</span>
                      <GradeTile letter={r.b.initialGrade} why={r.b.initialWhy ?? null} size="sm" />
                      <span className="text-[11px] text-[var(--muted)]">→</span>
                      <GradeTile letter={r.b.grade} why={null} size="sm" />
                    </span>
                    {!r.a.grade && !r.b.grade && r.a.gradeWhy ? (
                      <span className="max-w-[70px] text-[11px] leading-tight text-[var(--muted)]">{r.a.gradeWhy}</span>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-start gap-1 md:items-end md:justify-self-end">
                    <StatusChip status={r.status} />
                    {r.receiptNote ? <span className="max-w-[120px] text-[11px] leading-tight text-[#67e4f7]/70">{r.receiptNote}</span> : null}
                  </div>
                  <GradeWhy lines={r.why} />
                </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* ── Trade block ──────────────────────────────────────────────── */}
      {!loading && !err ? (
        <section className="flex flex-col gap-2.5">
          <div className="af-transaction-block-heading flex items-baseline gap-2">
            <span className={`${EYEBROW} text-[11px] text-[var(--muted)]`}>Trade block</span>
            <span className="h-px flex-1 bg-[var(--surface2)]" aria-hidden />
            <span className="text-[11px] text-[var(--muted)]">Players managers have flagged available</span>
          </div>
          {tradeBlock.length === 0 ? (
            <div className="rounded-2xl border border-[var(--line2)] bg-[var(--surface)] px-4 py-8 text-center">
              {/*
                * Three states, not two: a read that failed claims nothing about who is listed; with a
                * note, "empty" means nobody marked a player HERE; without one, it is the plain case.
                */}
              <p className="text-[13px] text-[var(--muted)]">
                {!tradeBlockReadable
                  ? 'We could not read the trade block'
                  : tradeBlockNote
                    ? 'No players marked on the trade block in AllFantasy'
                    : 'No players on the trade block yet'}
              </p>
              {tradeBlockNote ? (
                <p className="mx-auto mt-1.5 max-w-md text-[11px] text-[var(--muted)]" data-testid="trade-block-note">
                  {tradeBlockNote}
                </p>
              ) : null}
              <p className="mt-1.5 text-[11px] text-[var(--muted)]">
                {league.name} · {teams.length} teams
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {tradeBlock.map((item) => {
                const accent = positionAccent(item.position)
                const watched = interestMarks.has(item.playerId)
                return (
                  // Compact card (owner's reference, 2026-11-17): position · club and the short name on
                  // the left, the photo top-right, the owner on a strip tinted in the position colour.
                  <div
                    key={item.id}
                    className={`relative flex flex-col overflow-hidden rounded-xl border-2 ${accent.border} bg-[var(--surface)] shadow-sm`}
                    data-testid="trade-block-card"
                  >
                    <div className="flex items-start justify-between gap-2 px-3 pt-3 pb-2.5">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1 text-[12px] font-extrabold leading-tight tracking-wide">
                          <span className={accent.label}>{item.position}</span>
                          {item.team && item.teamLogoUrl ? <TeamLogo teamAbbr={item.team} sport={sport} logoUrl={item.teamLogoUrl} size={14} /> : null}
                          <span className="text-[var(--muted)]">{item.team || '—'}</span>
                        </p>
                        <p className="mt-1 truncate text-[16px] font-extrabold leading-tight text-[var(--text)]">
                          {shortDisplayName(item.name)}
                        </p>
                        {item.seasonStatsSummary?.length ? (
                          <p className="mt-1 text-[11px] leading-tight text-[var(--muted)]">{item.seasonStatsSummary.join(' · ')}</p>
                        ) : null}
                      </div>
                      <div className="relative shrink-0">
                        <PlayerImage
                          sleeperId={item.playerId}
                          headshotUrl={item.headshotUrl}
                          sport={sport}
                          name={item.name}
                          position={item.position}
                          size={38}
                          variant="round"
                        />
                        {/* The AF crest in place of the heart: the viewer's interest mark and how many
                            managers marked this player (owner's page review #9). */}
                        <button
                          type="button"
                          onClick={() => toggleInterest(item.playerId)}
                          className="absolute -top-2 -right-2 flex h-7 w-7 items-center justify-center"
                          aria-pressed={watched}
                          aria-label={`${watched ? 'Remove interest in' : 'Mark interest in'} ${item.name}${interest.counts[item.playerId] ? `, ${interest.counts[item.playerId]} interested` : ''}`}
                          data-testid="trade-block-crest"
                        >
                          <Crest on={watched} count={interest.counts[item.playerId] ?? 0} />
                        </button>
                      </div>
                    </div>
                    <p className={`truncate px-3 py-1.5 text-center text-[13px] font-bold text-[var(--text)] ${accent.strip}`}>
                      {item.ownerName}
                    </p>
                  </div>
                )
              })}
            </div>
          )}
          {tradeBlock.length > 0 && tradeBlockNote ? (
            <p className="text-[11px] text-[var(--muted)]" data-testid="trade-block-note">
              {tradeBlockNote}
            </p>
          ) : null}
        </section>
      ) : null}

      {/* ── Propose a trade: every manager's players as tiles (owner's page review #9) ── */}
      {!loading && !err ? (
        <TradeProposeGrid
          leagueId={league.id}
          platform={league.platform}
          tradeBlockPlayerIds={tradeBlockPlayerIds}
          watched={interestMarks}
          onToggleWatch={toggleInterest}
          interestCounts={interest.counts}
          onProposeFor={(rosterId, playerId) => {
            setProposeFor({ rosterId, playerId })
            setProposeOpen(true)
          }}
          onBlockChanged={() => void load({ background: true })}
        />
      ) : null}

      {/* ── Actions ──────────────────────────────────────────────────── */}
      {!loading && !err && !nothingAtAll ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-[240px] flex-1 text-[11px] leading-relaxed text-[var(--muted)]">
            Pending offers from Sleeper are shown for analysis only — AllFantasy can price them, not respond to
            them. AllFantasy proposals accept, reject and counter right here.
          </p>
          {proposeAffordance}
          <Link
            href={tradeCenterHref}
            className="rounded-lg border border-[var(--line2)] px-3.5 py-2 text-[12px] font-bold text-[var(--muted)] hover:border-[var(--line2)]"
          >
            Find a partner
          </Link>
        </div>
      ) : null}
      {sport === 'NFL' && !loading && !nothingAtAll ? <FantasyCalcCredit /> : null}

      <ProposeTradeModal
        open={proposeOpen}
        onClose={() => {
          setProposeOpen(false)
          setProposeFor(null)
        }}
        leagueId={league.id}
        teams={teams}
        platform={league.platform}
        leagueSettings={league.settings}
        sport={league.sport}
        initialPartnerRosterId={proposeFor?.rosterId ?? null}
        initialGetPlayerId={proposeFor?.playerId ?? null}
        onSubmitted={() => {
          setProposeOpen(false)
          setProposeFor(null)
          void load()
        }}
      />
    </div>
    </DynastyEraContext.Provider>
  )
}
