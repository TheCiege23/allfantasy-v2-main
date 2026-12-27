"use client"

import { readerLocale } from "@/lib/i18n/appLocale"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Trophy, Medal, Crown, Users, CalendarDays } from "lucide-react"
import { RetryNotice } from "./RetryNotice"
import { useOptionalLanguage } from "@/components/i18n/LanguageProviderClient"

/**
 * Legacy (rank / XP / career / achievements) — READ-ONLY.
 *
 * Every value here is real:
 *   - rank ring, level, tier, XP-to-next  → GET /api/user/rank
 *   - career grid (record/titles/…)       → same payload's career* fields
 *   - achievements                         → GET /api/achievements
 * The design handoff's showcase / visibility / banner PICKERS are intentionally
 * omitted: there is no backend to persist a showcase config (confirmed — no
 * columns, not in ProfileUpdatePayload), so shipping those controls would be
 * dead UI. See memory `settings-panels-data-backing`.
 */

type RankData = {
  tier?: string | null
  level?: number | null
  levelName?: string | null
  tierGroup?: string | null
  xpTotal?: number | string | null
  xpIntoLevel?: number | null
  xpForLevel?: number | null
  progressPct?: number | null
  nextLevelName?: string | null
  careerWins?: number | null
  careerLosses?: number | null
  careerChampionships?: number | null
  careerPlayoffAppearances?: number | null
  careerSeasonsPlayed?: number | null
  careerLeaguesPlayed?: number | null
  rankProcessing?: boolean | null
}

type Achievement = {
  id: string
  name: string
  description?: string
  icon?: string
  tier?: string
  earned?: boolean
  earnedAt?: string | null
}

const num = (v: unknown): number | null =>
  v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null

export function LegacyRankSettingsSection() {
  // Optional: this section is rendered on its own in tests, outside any LanguageProviderClient.
  const { t, tInterpolate } = useOptionalLanguage()
  const [rank, setRank] = useState<RankData | null>(null)
  const [achievements, setAchievements] = useState<Achievement[] | null>(null)
  const [rankLoading, setRankLoading] = useState(true)
  const [achievementsLoading, setAchievementsLoading] = useState(true)
  /* A failed fetch is not "no rank yet" — say which one it is, and offer the retry right there. */
  const [rankFailed, setRankFailed] = useState(false)
  const [achievementsFailed, setAchievementsFailed] = useState(false)

  // Set true on mount (not only at init) so a StrictMode remount does not leave it false.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /*
   * One loader per card, so "Try again" on the rank card does not refetch achievements (or blank
   * a list that loaded fine). Each was a one-shot effect whose only recovery was a page reload.
   */
  const loadRank = useCallback(async () => {
    setRankLoading(true)
    setRankFailed(false)
    const res = await fetch("/api/user/rank", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (!mounted.current) return
    if (res && typeof res === "object") setRank(res as RankData)
    else setRankFailed(true)
    setRankLoading(false)
  }, [])

  const loadAchievements = useCallback(async () => {
    setAchievementsLoading(true)
    setAchievementsFailed(false)
    const res = await fetch("/api/achievements", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (!mounted.current) return
    if (res && Array.isArray(res.achievements)) setAchievements(res.achievements as Achievement[])
    else setAchievementsFailed(true)
    setAchievementsLoading(false)
  }, [])

  useEffect(() => {
    void loadRank()
    void loadAchievements()
  }, [loadRank, loadAchievements])

  const level = num(rank?.level) ?? num(rank ? (rank as Record<string, unknown>).xpLevel : null)
  const pct = Math.max(0, Math.min(100, num(rank?.progressPct) ?? 0))
  const xpInto = num(rank?.xpIntoLevel)
  const xpFor = num(rank?.xpForLevel)
  const xpTotal = num(rank?.xpTotal)

  const careerTiles = [
    { key: "record", label: t("settings.rank.tileRecord"), icon: Trophy, value: winLoss(rank) },
    { key: "titles", label: t("settings.rank.tileTitles"), icon: Crown, value: fmt(rank?.careerChampionships) },
    { key: "playoffs", label: t("settings.rank.tilePlayoffs"), icon: Medal, value: fmt(rank?.careerPlayoffAppearances) },
    { key: "seasons", label: t("settings.rank.tileSeasons"), icon: CalendarDays, value: fmt(rank?.careerSeasonsPlayed) },
    { key: "leagues", label: t("settings.rank.tileLeagues"), icon: Users, value: fmt(rank?.careerLeaguesPlayed) },
  ]
  const hasCareer = careerTiles.some((tile) => tile.value !== "—")

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>{t("settings.nav.rank")}</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          {t("settings.rank.subtitle")}
        </p>
      </div>

      {/* Rank card */}
      <div className="rounded-xl border p-5" style={{ borderColor: "var(--border)", background: "var(--panel2)" }}>
        {rankLoading ? (
          <p className="text-sm" style={{ color: "var(--muted)" }}>{t("settings.rank.loading")}</p>
        ) : rankFailed ? (
          <RetryNotice
            message={t("settings.rank.loadFailed")}
            onRetry={() => void loadRank()}
            testId="legacy-rank-retry"
          />
        ) : level == null && xpTotal == null ? (
          <div className="text-sm" style={{ color: "var(--muted)" }}>
            {rank?.rankProcessing ? t("settings.rank.processing") : t("settings.rank.empty")}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-6">
            <div
              className="grid h-24 w-24 shrink-0 place-items-center rounded-full"
              style={{ background: `conic-gradient(var(--accent-cyan) ${pct}%, var(--border) ${pct}% 100%)` }}
              /* Was aria-hidden — on the element that holds the level number, so it was never read out. */
              role="img"
              aria-label={
                level != null ? tInterpolate("settings.rank.levelAria", { level }) : t("settings.rank.levelUnsetAria")
              }
            >
              <div
                className="flex h-[76px] w-[76px] flex-col items-center justify-center rounded-full"
                style={{ background: "var(--panel2)" }}
              >
                <span className="text-xl font-bold" style={{ color: "var(--text)" }}>{level ?? "—"}</span>
                <span className="text-[11px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{t("settings.rank.level")}</span>
              </div>
            </div>
            <div className="min-w-0 flex-1">
              {rank?.tierGroup || rank?.tier ? (
                <div
                  className="text-xs font-bold uppercase tracking-wide"
                  style={{ color: "var(--accent-cyan-strong)" }}
                >
                  {rank?.tierGroup ?? rank?.tier}
                </div>
              ) : null}
              {rank?.levelName ? (
                <div className="mt-0.5 text-lg font-semibold" style={{ color: "var(--text)" }}>{rank.levelName}</div>
              ) : null}
              <div className="mt-1.5 text-xs" style={{ color: "var(--muted)" }}>
                {xpInto != null && xpFor != null
                  ? tInterpolate("settings.rank.xpProgress", {
                      into: xpInto.toLocaleString(readerLocale()),
                      needed: xpFor.toLocaleString(readerLocale()),
                    })
                  : xpTotal != null
                    ? tInterpolate("settings.rank.xpTotal", { total: xpTotal.toLocaleString(readerLocale()) })
                    : ""}
                {rank?.nextLevelName ? tInterpolate("settings.rank.nextLevel", { name: rank.nextLevelName }) : ""}
              </div>
              <div
                className="mt-2 h-1.5 max-w-sm overflow-hidden rounded-full"
                style={{ background: "var(--border)" }}
                role="progressbar"
                aria-label={t("settings.rank.progressAria")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct)}
              >
                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--accent-cyan)" }} />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Career grid */}
      {hasCareer ? (
        <div className="rounded-xl border p-5" style={{ borderColor: "var(--border)", background: "var(--panel2)" }}>
          <p className="mb-4 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--muted2)" }}>{t("settings.rank.career")}</p>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {careerTiles.map(({ key, label, icon: Icon, value }) => (
              <div key={key} className="flex flex-col gap-1">
                <Icon className="h-4 w-4" style={{ color: "var(--accent-cyan-strong)" }} />
                <span className="text-lg font-bold" style={{ color: "var(--text)" }}>{value}</span>
                <span className="text-[11px]" style={{ color: "var(--muted)" }}>{label}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Achievements */}
      <div className="rounded-xl border p-5" style={{ borderColor: "var(--border)", background: "var(--panel2)" }}>
        <div className="mb-4 flex items-center justify-between">
          <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--muted2)" }}>{t("settings.rank.achievements")}</p>
          <Link href="/af-legacy" className="-mr-2 inline-flex min-h-[44px] items-center px-2 text-xs font-medium" style={{ color: "var(--accent-cyan-strong)" }}>
            {t("settings.rank.viewAll")}
          </Link>
        </div>
        {achievementsLoading ? (
          <p className="text-sm" style={{ color: "var(--muted)" }}>{t("settings.rank.achievementsLoading")}</p>
        ) : achievementsFailed ? (
          <RetryNotice
            message={t("settings.rank.achievementsFailed")}
            onRetry={() => void loadAchievements()}
            testId="legacy-achievements-retry"
          />
        ) : !achievements || achievements.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--muted)" }}>{t("settings.rank.achievementsEmpty")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {achievements.map((a) => {
              const earned = Boolean(a.earned)
              return (
                <div
                  key={a.id}
                  className="flex items-start gap-2.5 rounded-lg border p-3"
                  style={{
                    borderColor: earned ? "var(--accent-cyan)" : "var(--border)",
                    background: earned ? "color-mix(in srgb, var(--accent-cyan) 12%, transparent)" : "transparent",
                    opacity: earned ? 1 : 0.55,
                  }}
                  title={a.description ?? a.name}
                >
                  <span className="text-lg leading-none">{earned ? (a.icon || "🏆") : "🔒"}</span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold" style={{ color: "var(--text)" }}>{a.name}</div>
                    <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                      {earned ? t("settings.rank.unlocked") : t("settings.rank.locked")}
                    </div>
                    {/* The description lived only in `title` — invisible on touch and unreliable for screen readers. */}
                    {a.description ? (
                      <div className="mt-0.5 line-clamp-2 text-[11px]" style={{ color: "var(--muted)" }}>
                        {a.description}
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function fmt(v: number | null | undefined): string {
  const n = num(v)
  return n == null ? "—" : n.toLocaleString(readerLocale())
}

function winLoss(rank: RankData | null): string {
  const w = num(rank?.careerWins)
  const l = num(rank?.careerLosses)
  if (w == null && l == null) return "—"
  return `${w ?? 0}-${l ?? 0}`
}

