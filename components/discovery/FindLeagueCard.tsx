"use client"

import { readerLocale } from "@/lib/i18n/appLocale"
import Link from "next/link"
import { useState } from "react"
import { CommishReputationBadge } from "@/components/commish-reputation/CommishReputationBadge"
import { Calendar, ExternalLink, Lock, ShieldCheck, User, Sparkles, Zap } from "lucide-react"
import { trackDiscoveryJoinClick } from "@/lib/discovery-analytics/client"
import { getFanCredBoundaryDisclosureShort } from "@/lib/legal/FanCredBoundaryDisclosure"
import type { DiscoveryCard, RankBand } from "@/lib/public-discovery/types"
import { cardDraft, cardSeats } from "@/lib/public-discovery/findLeagueGuide"
import { useUserTimezone } from "@/hooks/useUserTimezone"
import { useOptionalLanguage } from "@/components/i18n/LanguageProviderClient"
import { platformLabel, verificationLabel } from "@/lib/public-discovery/externalListing"
import { vibeLabel } from "@/lib/public-discovery/vibes"
import {
  RANK_BAND_HINTS,
  RANK_BAND_LABELS,
  TIME_ZONE_REGION_LABELS,
  resolveViewerTimeZone,
  timeZoneRegionFor,
} from "@/lib/public-discovery/findLeagueFilters"

interface FindLeagueCardProps {
  league: DiscoveryCard
}

type T = (key: string) => string

/*
 * 🛑 IN SPANISH THE CARD WAS ENGLISH EXCEPT ONE BUTTON (2026-11-07). Only "Ask to join" went through
 * t(); the badge, the chips, the detail labels and the commissioner-approval line were literals. Every
 * string the card shows now comes from `findLeague.card.*` (English in translations.ts, Spanish in
 * translations-es-parity.ts). The English values are the text the card always showed. The older
 * "Request a spot" button and the imported-league lines are unchanged.
 */

/** `t(key)`, or `fallback` when the dictionary has no entry (t returns the key itself then). */
function tOrFallback(t: T, key: string, fallback: string): string {
  const v = t(key)
  return v && v !== key ? v : fallback
}

/** The dictionary label for a raw code (a style, a draft type), or the code made readable. */
function codeLabel(t: T, prefix: string, raw: string): string {
  return tOrFallback(t, `${prefix}.${raw}`, raw.replace(/_/g, " "))
}

/** "Sun, Sep 6, 7:30 PM EDT" on the viewer's clock (see resolveViewerTimeZone); null when unreadable. */
function formatDraftTime(iso: string, timeZone: string | null): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  try {
    return new Intl.DateTimeFormat(readerLocale(), {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
      ...(timeZone ? { timeZone } : {}),
    }).format(d)
  } catch {
    return null
  }
}

/**
 * A chip's text colour that reads in BOTH themes. The chip colours were written for the dark theme
 * (light text on a tinted panel) and measured 1.3–1.6:1 contrast on the light theme's white cards. Mixing
 * each hue with the theme's own text colour darkens it in light mode and keeps it light in dark mode.
 */
function tone(color: string): string {
  return `color-mix(in srgb, ${color} 40%, var(--text))`
}

const RANK_BAND_STYLES: Record<RankBand, { background: string; color: string }> = {
  step_up: { background: "rgba(244, 114, 182, 0.14)", color: tone("rgb(249, 168, 212)") },
  your_level: { background: "rgba(56, 189, 248, 0.14)", color: tone("rgb(125, 211, 252)") },
  chill: { background: "rgba(52, 211, 153, 0.14)", color: tone("rgb(110, 231, 183)") },
}

function isNew(createdAt: string): boolean {
  try {
    const d = new Date(createdAt)
    return Date.now() - d.getTime() < 7 * 24 * 60 * 60 * 1000
  } catch {
    return false
  }
}

function formatLeagueType(league: DiscoveryCard, t: T): string {
  const style = String(league.leagueStyle ?? "").trim()
  if (style.length > 0) return codeLabel(t, "findLeague.card.style", style)
  return codeLabel(t, "findLeague.card.source", String(league.leagueType ?? league.source ?? "league"))
}

function formatDraftType(draftType: string | null | undefined, t: T): string | null {
  const raw = String(draftType ?? "").trim()
  return raw ? codeLabel(t, "findLeague.card.draftType", raw) : null
}

/**
 * The card's corner badge, or null. A plain public fantasy league has none (2026-11-25, the simplify
 * pass): Find a League lists public leagues, so "Public league" on every card told nobody anything. The
 * badge still marks what is different — a private league, a creator league, a bracket, another platform.
 */
function getSourceLabel(league: DiscoveryCard, t: T): string | null {
  const source = league.source
  if (league.joinMode === "request") return `Plays on ${platformLabel(league.externalPlatform)}`
  if (league.joinMode === "approval") return t("findLeague.card.privateLeague")
  if (source === "fantasy") return null
  if (source === "creator") return t("findLeague.card.creatorLeague")
  return t("findLeague.card.bracket")
}

function getSourceBadgeStyle(source: DiscoveryCard["source"]): {
  background: string
  color: string
} {
  if (source === "fantasy") {
    return { background: "rgba(14, 165, 233, 0.14)", color: tone("rgb(125, 211, 252)") }
  }
  if (source === "creator") {
    return { background: "rgba(168, 85, 247, 0.15)", color: tone("rgb(216, 180, 254)") }
  }
  return { background: "rgba(59, 130, 246, 0.15)", color: tone("rgb(96, 165, 250)") }
}

type TI = (key: string, vars?: Record<string, string | number>) => string

/** "18 leagues since 2026" — who you'd be playing for, before you join. */
function commishLine(league: DiscoveryCard, t: T, ti: TI): string | null {
  const parts: string[] = []
  const run = league.commissionerLeaguesRun ?? 0
  if (run > 0) parts.push(run === 1 ? t("findLeague.card.commishLeaguesOne") : ti("findLeague.card.commishLeagues", { count: run }))
  if (league.commissionerSinceYear) parts.push(ti("findLeague.card.commishSince", { year: league.commissionerSinceYear }))
  return parts.length > 0 ? parts.join(" ") : null
}

/** "2026 season · snake draft", with the tournament first when there is one. */
function factsLine(league: DiscoveryCard, t: T, ti: TI): string {
  const draftType = formatDraftType(league.draftType, t)
  return [
    league.tournamentName || null,
    league.season != null ? ti("findLeague.card.season", { season: league.season }) : null,
    draftType ? ti("findLeague.card.draftKind", { value: draftType }) : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

export function FindLeagueCard({ league }: FindLeagueCardProps) {
  const { t, tInterpolate } = useOptionalLanguage()
  const { timezone: profileTimeZone } = useUserTimezone()
  const viewerZone = resolveViewerTimeZone(profileTimeZone)
  const leagueRegion = timeZoneRegionFor(league.timezone)
  const rankBand = league.rankBand ?? null
  const paidBoundaryDisclosure = getFanCredBoundaryDisclosureShort()
  const isFull = league.maxMembers > 0 && league.memberCount >= league.maxMembers
  const fillingFast =
    !isFull && league.maxMembers > 0 && league.fillPct >= 50
  const showNew = isNew(league.createdAt)
  const hasAI = Array.isArray(league.aiFeatures) && league.aiFeatures.length > 0
  const canJoinDirect =
    !isFull &&
    !(league.inviteOnlyByTier === true || league.canJoinByRanking === false)
  const sourceBadgeStyle = getSourceBadgeStyle(league.source)
  const visibleAiFeatures = hasAI ? league.aiFeatures.slice(0, 2) : []
  // A private league: no page to view and no code to join with — the commissioner approves.
  const isApproval = league.joinMode === "approval"
  const draft = cardDraft(league)
  const draftTime = draft.kind === "scheduled" ? formatDraftTime(draft.iso, viewerZone) : null
  const seats = cardSeats(league)
  const facts = factsLine(league, t, tInterpolate)
  const commish = commishLine(league, t, tInterpolate)

  return (
    <article
      data-testid={`find-league-card-${league.id}`}
      className="group rounded-2xl border overflow-hidden flex flex-col h-full transition-all duration-200 hover:border-[color:color-mix(in_srgb,var(--accent)_35%,transparent)] hover:shadow-lg"
      style={{
        borderColor: "var(--border)",
        background:
          "linear-gradient(155deg, color-mix(in srgb, var(--panel2) 32%, var(--panel)) 0%, var(--panel) 72%)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.14)",
      }}
    >
      <div className="p-3 sm:p-4 flex-1 flex flex-col gap-2.5 sm:gap-3">
        <div className="flex items-start justify-between gap-2">
          <h3
            className="font-semibold text-sm sm:text-base leading-tight truncate flex-1 min-w-0"
            style={{ color: "var(--text)" }}
          >
            {league.name}
          </h3>
          {getSourceLabel(league, t) ? (
          <span
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
            style={sourceBadgeStyle}
            data-testid={`find-league-source-${league.id}`}
          >
            {getSourceLabel(league, t)}
          </span>
          ) : null}
        </div>

        {/* League badges */}
        <div className="flex flex-wrap gap-1.5">
          <span
            className="inline-flex items-center rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium"
            style={{ background: "var(--panel2)", color: "var(--text)" }}
          >
            {league.sport}
          </span>
          <span
            className="inline-flex items-center rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium capitalize"
            style={{ background: "rgba(148, 163, 184, 0.14)", color: tone("rgb(203, 213, 225)") }}
          >
            {formatLeagueType(league, t)}
          </span>
          {league.isPaid ? (
            <span
              className="inline-flex items-center rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium"
              title={paidBoundaryDisclosure}
              style={{ background: "rgba(234, 179, 8, 0.15)", color: tone("rgb(250, 204, 21)") }}
            >
              {t("findLeague.card.paid")}
            </span>
          ) : (
            <span
              className="inline-flex items-center rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium"
              style={{ background: "rgba(34, 197, 94, 0.12)", color: tone("rgb(74, 222, 128)") }}
            >
              {t("findLeague.card.free")}
            </span>
          )}
          {fillingFast && (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium"
              style={{ background: "rgba(34, 211, 238, 0.12)", color: tone("rgb(34, 211, 238)") }}
            >
              <Zap className="h-3 w-3" />
              {t("findLeague.card.fillingFast")}
            </span>
          )}
          {showNew && (
            <span
              className="inline-flex items-center rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium"
              style={{ background: "rgba(251, 146, 60, 0.15)", color: tone("rgb(251, 146, 60)") }}
            >
              {t("findLeague.card.new")}
            </span>
          )}
          {hasAI && (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-medium"
              style={{ background: "rgba(167, 139, 250, 0.15)", color: tone("rgb(196, 181, 253)") }}
            >
              <Sparkles className="h-3 w-3" />
              {t("findLeague.card.aiEnabled")}
            </span>
          )}
          {rankBand ? (
            <span
              data-testid={`find-league-rank-band-${league.id}`}
              className="inline-flex items-center rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-semibold"
              title={tOrFallback(t, `findLeague.card.rankBandHint.${rankBand}`, RANK_BAND_HINTS[rankBand])}
              style={RANK_BAND_STYLES[rankBand]}
            >
              {tOrFallback(t, `findLeague.card.rankBand.${rankBand}`, RANK_BAND_LABELS[rankBand])}
            </span>
          ) : null}
        </div>
        {league.isPaid ? (
          <p className="text-[11px]" style={{ color: tone("rgba(250, 204, 21, 0.75)") }} data-testid={`find-league-paid-${league.id}`}>
            {league.entryFee ? `${tInterpolate("findLeague.card.entryFee", { fee: league.entryFee })} ` : ""}
            {t("findLeague.card.paidNote")}
          </p>
        ) : null}

        {league.vibes && league.vibes.length > 0 ? (
          <div className="flex flex-wrap gap-1.5" data-testid={`find-league-vibes-${league.id}`}>
            {league.vibes.map((vibe) => (
              <span
                key={vibe}
                className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style={{ background: "rgba(251, 191, 36, 0.12)", color: tone("rgb(252, 211, 77)") }}
              >
                {vibeLabel(vibe)}
              </span>
            ))}
          </div>
        ) : null}

        {facts ? (
          <p className="text-xs sm:text-sm truncate" style={{ color: "var(--muted)" }} data-testid={`find-league-facts-${league.id}`}>
            {facts}
          </p>
        ) : null}
        {visibleAiFeatures.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {visibleAiFeatures.map((feature) => (
              <span
                key={`${league.id}-${feature}`}
                className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
                style={{ borderColor: "rgba(167, 139, 250, 0.35)", color: tone("rgb(221, 214, 254)") }}
              >
                {feature}
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex flex-col gap-1 text-[11px] sm:text-xs" style={{ color: "var(--muted)" }}>
          <span className="flex items-center gap-1" data-testid={`find-league-draft-time-${league.id}`}>
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            {draft.kind === "done" ? (
              t("findLeague.card.draftDone")
            ) : draft.kind === "live" ? (
              t("findLeague.card.draftLive")
            ) : draft.kind === "paused" ? (
              t("findLeague.card.draftPaused")
            ) : draftTime ? (
              <>
                {tInterpolate("findLeague.card.draftAt", { when: draftTime })}
                <span className="opacity-70">{t("findLeague.card.yourTime")}</span>
              </>
            ) : (
              t("findLeague.card.draftNotScheduledYet")
            )}
          </span>
          {leagueRegion ? (
            <span>{tInterpolate("findLeague.card.runsOn", { region: TIME_ZONE_REGION_LABELS[leagueRegion] })}</span>
          ) : null}
          {league.leagueCareerLevel != null ? (
            <span data-testid={`find-league-level-${league.id}`}>
              {tInterpolate("findLeague.card.levelLeague", { level: league.leagueCareerLevel })}
            </span>
          ) : null}
          {isApproval ? null : (
            <span className="flex min-w-0 flex-wrap items-center gap-1" data-testid={`find-league-commish-${league.id}`}>
              <User className="h-3.5 w-3.5 shrink-0" />
              {t("findLeague.card.runBy")}
              {league.commissionerUsername ? (
                <Link href={`/profile/${encodeURIComponent(league.commissionerUsername)}`} className="underline-offset-2 hover:underline">
                  {league.commissionerName || league.commissionerUsername}
                </Link>
              ) : (
                <span>{league.commissionerName || "Commissioner"}</span>
              )}
              <CommishReputationBadge reputation={league.commissionerReputation} className="ml-1" />
              {commish ? <span className="opacity-80">· {commish}</span> : null}
            </span>
          )}
        </div>
        {league.joinMode === "request" && league.listingVerification ? (
          <p
            className="flex items-center gap-1 text-[11px] sm:text-xs"
            style={{ color: league.listingVerification === "provider" ? "rgb(110, 231, 183)" : "var(--muted)" }}
            data-testid={`find-league-verified-${league.id}`}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            {verificationLabel(league.listingVerification, league.externalPlatform)}
          </p>
        ) : null}
        {isApproval ? (
          <p
            className="flex items-center gap-1 text-[11px] sm:text-xs"
            style={{ color: "var(--muted)" }}
            data-testid={`find-league-private-note-${league.id}`}
          >
            <Lock className="h-3.5 w-3.5 shrink-0" />
            {t("findLeague.card.privateNote")}
          </p>
        ) : null}
        {league.listingNote ? (
          <p className="text-xs italic" style={{ color: "var(--text)" }}>
            &ldquo;{league.listingNote}&rdquo;
          </p>
        ) : null}
        <p className="text-[11px] sm:text-xs font-medium" style={{ color: "var(--text)" }} data-testid={`find-league-seats-${league.id}`}>
          {seats.kind === "open"
            ? seats.left === 1
              ? tInterpolate("findLeague.card.seatsLeftOne", { teams: seats.teams })
              : tInterpolate("findLeague.card.seatsLeft", { left: seats.left, teams: seats.teams })
            : seats.kind === "full"
              ? tInterpolate("findLeague.card.seatsFull", { teams: seats.teams })
              : tInterpolate("findLeague.card.managers", { count: seats.members })}
        </p>
        {league.maxMembers > 0 && (
          <div
            className="-mt-1 h-1.5 rounded-full overflow-hidden"
            style={{ background: "var(--panel2)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, league.fillPct)}%`,
                background: isFull ? "var(--muted)" : fillingFast ? "rgba(251,146,60,0.85)" : "var(--accent)",
              }}
            />
          </div>
        )}
      </div>
      <div
        className="px-3 py-2 sm:p-4 flex flex-wrap items-center gap-2 border-t"
        style={{ borderColor: "var(--border)" }}
      >
        {league.joinMode === "request" || isApproval ? null : (
        <Link
          href={league.detailUrl}
          data-testid={`find-league-view-${league.id}`}
          className="rounded-lg border px-2.5 sm:px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center text-xs sm:text-sm font-medium transition-colors hover:bg-white/5 touch-manipulation"
          style={{ borderColor: "var(--border)", color: "var(--text)" }}
        >
          {t("findLeague.card.view")}
        </Link>
        )}
        {isApproval && !isFull ? (
          <AskToJoinButton league={league} />
        ) : league.joinMode === "request" && !isFull ? (
          <RequestSpotButton league={league} />
        ) : isFull ? (
          <span
            data-testid={`find-league-full-${league.id}`}
            className="rounded-lg px-2.5 sm:px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center text-xs sm:text-sm font-medium"
            style={{ background: "var(--panel2)", color: "var(--muted)" }}
          >
            {t("findLeague.card.full")}
          </span>
        ) : league.requiresCareerApproval ? (
          <Link
            href={league.joinUrl}
            data-testid={`find-league-career-request-${league.id}`}
            className="rounded-lg border px-3 py-2.5 text-sm font-medium"
            style={{ borderColor: "var(--border)", color: "var(--text)" }}
          >
            Request to join
          </Link>
        ) : league.inviteOnlyByTier === true || league.canJoinByRanking === false ? (
          <span
            data-testid={`find-league-invite-required-${league.id}`}
            className="rounded-lg px-2.5 sm:px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center text-xs sm:text-sm font-medium"
            style={{ background: "rgba(251, 146, 60, 0.14)", color: tone("rgb(251, 146, 60)") }}
            title="This league is outside your current rank window and needs commissioner invite."
          >
            Invite required
          </span>
        ) : (
          <Link
            href={league.joinUrl}
            data-testid={`find-league-join-${league.id}`}
            onClick={() =>
              trackDiscoveryJoinClick({
                leagueId: league.id,
                source: league.source,
                leagueName: league.name,
                sport: league.sport,
                joinUrl: league.joinUrl,
              })
            }
            className="rounded-lg px-2.5 sm:px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center text-xs sm:text-sm font-medium transition-opacity hover:opacity-90 touch-manipulation"
            style={{ background: "var(--accent)", color: "var(--bg)" }}
            aria-disabled={!canJoinDirect}
            title={league.isPaid ? paidBoundaryDisclosure : undefined}
          >
            {t("findLeague.card.join")}
          </Link>
        )}
        {league.creatorSlug && (
          <Link
            href={`/creators/${encodeURIComponent(league.creatorSlug)}`}
            className="text-sm font-medium ml-auto"
            style={{ color: "var(--accent)" }}
          >
            Creator
          </Link>
        )}
      </div>
    </article>
  )
}

/**
 * "Request a spot" for a league that plays on another platform: there is no seat to take here,
 * so the player asks and the commissioner answers with their platform invite.
 */
function RequestSpotButton({ league }: { league: DiscoveryCard }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState("")
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const [error, setError] = useState("")

  const send = async () => {
    setState("sending")
    setError("")
    try {
      const r = await fetch(`/api/find-league/leagues/${encodeURIComponent(league.id)}/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ message }),
      })
      const body = (await r.json().catch(() => ({}))) as { error?: string }
      if (r.status === 401) {
        window.location.href = `/login?callbackUrl=${encodeURIComponent("/find-league")}`
        return
      }
      if (!r.ok) throw new Error(body.error || "")
      setState("sent")
    } catch (e) {
      setState("error")
      setError(e instanceof Error && e.message ? e.message : "That didn't send. Try again.")
    }
  }

  if (state === "sent") {
    return (
      <span
        className="text-xs sm:text-sm font-medium"
        style={{ color: tone("rgb(110, 231, 183)") }}
        data-testid={`find-league-request-sent-${league.id}`}
      >
        Request sent. The commissioner will answer with their {platformLabel(league.externalPlatform)} invite.
      </span>
    )
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid={`find-league-request-${league.id}`}
        className="rounded-lg px-2.5 sm:px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium touch-manipulation"
        style={{ background: "var(--accent)", color: "var(--bg)" }}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Request a spot
      </button>
    )
  }

  return (
    <div className="w-full space-y-2">
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value.slice(0, 500))}
        rows={2}
        placeholder="Say hi: your experience, what you're looking for (optional)"
        aria-label="Message to the commissioner"
        data-testid={`find-league-request-message-${league.id}`}
        className="w-full rounded-lg border px-3 py-2 text-sm"
        style={{ borderColor: "var(--border)", background: "var(--panel)", color: "var(--text)" }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void send()}
          disabled={state === "sending"}
          data-testid={`find-league-request-send-${league.id}`}
          className="rounded-lg px-3 py-2 min-h-[40px] text-sm font-medium disabled:opacity-60 touch-manipulation"
          style={{ background: "var(--accent)", color: "var(--bg)" }}
        >
          {state === "sending" ? "Sending…" : "Send request"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-[40px] text-sm" style={{ color: "var(--muted)" }}>
          Cancel
        </button>
      </div>
      {state === "error" ? (
        <p role="alert" className="text-xs" style={{ color: tone("rgb(248, 113, 113)") }}>
          {error}
        </p>
      ) : null}
    </div>
  )
}

type AskState = "idle" | "open" | "sending" | "pending" | "approved" | "member" | "error"

/**
 * "Ask to join" for a PRIVATE AllFantasy league (lib/public-discovery/privateLeagueRequests.ts).
 * The commissioner approves every new manager; once they have, the player takes the seat on
 * /join?approved=<id>. Each answer the request route can give has a state here, so asking twice,
 * being already in, or already approved never reads as an error.
 */
function AskToJoinButton({ league }: { league: DiscoveryCard }) {
  const { t } = useOptionalLanguage()
  const [state, setState] = useState<AskState>("idle")
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const send = async () => {
    setState("sending")
    setError("")
    try {
      const r = await fetch(`/api/find-league/leagues/${encodeURIComponent(league.id)}/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ message }),
      })
      const body = (await r.json().catch(() => ({}))) as { error?: string; status?: string }
      if (r.status === 401) {
        window.location.href = `/login?callbackUrl=${encodeURIComponent("/find-league")}`
        return
      }
      if (!r.ok) throw new Error(body.error || "")
      setState(body.status === "member" ? "member" : body.status === "accepted" ? "approved" : "pending")
    } catch (e) {
      setState("error")
      setError(e instanceof Error && e.message ? e.message : t("findLeague.ask.sendFailed"))
    }
  }

  if (state === "member") {
    return (
      <Link
        href={`/league/${encodeURIComponent(league.id)}`}
        data-testid={`find-league-ask-member-${league.id}`}
        className="rounded-lg border px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center text-xs sm:text-sm font-medium"
        style={{ borderColor: "var(--border)", color: "var(--text)" }}
      >
        {t("findLeague.ask.member")}
      </Link>
    )
  }

  if (state === "approved") {
    return (
      <Link
        href={`/join?approved=${encodeURIComponent(league.id)}`}
        data-testid={`find-league-ask-approved-${league.id}`}
        className="rounded-lg px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center text-xs sm:text-sm font-semibold"
        style={{ background: "var(--accent)", color: "var(--bg)" }}
      >
        {t("findLeague.ask.approved")}
      </Link>
    )
  }

  if (state === "pending") {
    return (
      <p
        className="py-2 text-xs sm:text-sm font-medium"
        style={{ color: "var(--text)" }}
        data-testid={`find-league-ask-pending-${league.id}`}
        role="status"
      >
        {t("findLeague.ask.pending")}
      </p>
    )
  }

  if (state === "idle") {
    return (
      <button
        type="button"
        onClick={() => setState("open")}
        data-testid={`find-league-ask-${league.id}`}
        className="rounded-lg px-2.5 sm:px-3 py-2.5 min-h-[40px] sm:min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium touch-manipulation"
        style={{ background: "var(--accent)", color: "var(--bg)" }}
      >
        <Lock className="h-3.5 w-3.5" />
        {t("findLeague.ask.button")}
      </button>
    )
  }

  return (
    <div className="w-full space-y-2">
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value.slice(0, 500))}
        rows={2}
        placeholder={t("findLeague.ask.placeholder")}
        aria-label={t("findLeague.ask.messageLabel")}
        data-testid={`find-league-ask-message-${league.id}`}
        className="w-full rounded-lg border px-3 py-2 text-sm"
        style={{ borderColor: "var(--border)", background: "var(--panel)", color: "var(--text)" }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void send()}
          disabled={state === "sending"}
          data-testid={`find-league-ask-send-${league.id}`}
          className="rounded-lg px-3 py-2 min-h-[40px] text-sm font-medium disabled:opacity-60 touch-manipulation"
          style={{ background: "var(--accent)", color: "var(--bg)" }}
        >
          {state === "sending" ? t("findLeague.ask.sending") : t("findLeague.ask.send")}
        </button>
        <button type="button" onClick={() => setState("idle")} className="min-h-[40px] text-sm" style={{ color: "var(--muted)" }}>
          {t("findLeague.ask.cancel")}
        </button>
      </div>
      {state === "error" ? (
        <p role="alert" className="text-xs" style={{ color: tone("rgb(248, 113, 113)") }}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
