'use client'

export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import { LandingToolVisitTracker } from '@/components/landing/LandingToolVisitTracker'
import EngagementEventTracker from '@/components/engagement/EngagementEventTracker'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { scoringFormatText } from '@/lib/core-app/scoringFormatText'
import { careerShareToolMessages } from '@/lib/core-app/messages/careerShareTool'
import { getIntlLocale } from '@/lib/i18n/constants'

type ShareType = 'legacy' | 'trade' | 'rankings' | 'exposure' | 'waiver'
type ShareStyle = 'clean' | 'funny' | 'hype' | 'balanced' | 'humble' | 'trash_talk'
type SharePlatform = 'x' | 'tiktok' | 'instagram' | 'threads'

interface ShareResult {
  ok: boolean
  share_text: string
  caption: string
  alt_captions: string[]
  hashtags: string[]
  platform: SharePlatform
  style: ShareStyle
  rate_limit: { remaining: number; retryAfterSec: number }
}

interface DynastyReport {
  overallOutlook: string
  topDynastyAssets: { name: string; reason: string; dynastyTier: string }[]
  biggestRisks: { name: string; reason: string; severity: string }[]
  projected3YearRank: string
  confidenceScore: number
  contenderOrRebuilder: string
  keyRecommendations: string[]
  windowStatus: string
  shareText: string
}

interface RewardStatus {
  totalEarned: number
  unredeemedTokens: number
  canShareToday: boolean
}

interface LeagueOption {
  id: string
  name: string
  platform: string
  sport: string
  scoring: string
  teamCount: number
  isDynasty: boolean
}

interface RankSnapshot {
  careerTier: number
  careerTierName: string
  careerLevel: number
  careerXp: string
  aiReportGrade: string | null
  aiScore: number | null
  aiInsight: string
}

interface RankResponse {
  imported: boolean
  rank: RankSnapshot | null
  legacyUsername?: string | null
}

type Words = typeof careerShareToolMessages.en

const SHARE_TABS: Array<{ type: ShareType; icon: string }> = [
  { type: 'legacy', icon: '🏆' },
  { type: 'trade', icon: '⚔️' },
  { type: 'rankings', icon: '📊' },
  { type: 'exposure', icon: '📈' },
  { type: 'waiver', icon: '💧' },
]

const STYLE_OPTIONS: Array<{ value: ShareStyle; icon: string }> = [
  { value: 'balanced', icon: '⚖️' },
  { value: 'hype', icon: '🔥' },
  { value: 'funny', icon: '😂' },
  { value: 'humble', icon: '🙏' },
  { value: 'trash_talk', icon: '💬' },
  { value: 'clean', icon: '✨' },
]

const PLATFORM_OPTIONS: Array<{ value: SharePlatform; label: string; limit: number }> = [
  { value: 'x', label: '𝕏 X / Twitter', limit: 280 },
  { value: 'instagram', label: '📸 Instagram', limit: 2200 },
  { value: 'tiktok', label: '🎵 TikTok', limit: 150 },
  { value: 'threads', label: '🧵 Threads', limit: 500 },
]

/** The reader's word for a fixed English value (`signal_Buy`, `window_REBUILDING`), or the value itself. */
function wordFor(m: Words, key: string, value: string): string {
  const word = (m as Record<string, unknown>)[key]
  return typeof word === 'string' ? word : value
}

const REFUSALS = ['refusal_wrongAccount', 'refusal_notLinked', 'refusal_signIn', 'refusal_noLeagues'] as const

/** Why the server said no, when it is something the reader can act on. A technical failure says `fallback`. */
function shownRefusal(m: Words, sent: string | undefined, fallback: string): string {
  if (!sent) return fallback
  if (sent.startsWith("You've reached today's limit")) return m === careerShareToolMessages.en ? sent : m.dailyLimit
  const known = REFUSALS.find((key) => careerShareToolMessages.en[key] === sent)
  return known ? m[known] : fallback
}

function formatWindowStatus(status: string | undefined) {
  return String(status ?? '')
    .replace(/_/g, ' ')
    .trim()
}

function LoginRequiredState() {
  const m = useMessages(careerShareToolMessages)
  return (
    <div className="min-h-screen bg-[#07071a] text-white">
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <div className="rounded-3xl border border-white/8 bg-[#0c0c1e] p-8 text-center">
          <div className="text-xs font-bold uppercase tracking-[0.3em] text-violet-300">{m.title}</div>
          <h1 className="mt-4 text-3xl font-black">{m.signInTitle}</h1>
          <p className="mt-3 text-sm leading-6 text-white/55">
            {m.signInBody}
          </p>
          <Link
            href="/login?callbackUrl=%2Fcareer-share"
            className="mt-6 inline-flex rounded-2xl border border-violet-500/30 bg-violet-500/10 px-5 py-3 text-sm font-bold text-violet-200 hover:bg-violet-500/20"
          >
            {m.signIn}
          </Link>
        </div>
      </div>
    </div>
  )
}

export default function CareerSharePage() {
  const { data: session, status } = useSession()
  const m = useMessages(careerShareToolMessages)
  const { language } = useOptionalLanguage()

  const [activeType, setActiveType] = useState<ShareType>('legacy')
  const [style, setStyle] = useState<ShareStyle>('balanced')
  const [platform, setPlatform] = useState<SharePlatform>('x')
  const [username, setUsername] = useState('')
  const usernameTyped = useRef(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ShareResult | null>(null)
  const [activeCaption, setActiveCaption] = useState('')
  const [report, setReport] = useState<DynastyReport | null>(null)
  const [reportLoading, setReportLoading] = useState(false)
  const [reportExpanded, setReportExpanded] = useState(true)
  const [rewards, setRewards] = useState<RewardStatus | null>(null)
  const [copied, setCopied] = useState<'no' | 'copied' | 'token'>('no')
  const [error, setError] = useState<string | null>(null)
  const [rateLimitSecs, setRateLimitSecs] = useState(0)

  const [tradeGiveList, setTradeGiveList] = useState<string[]>(['', ''])
  const [tradeGetList, setTradeGetList] = useState<string[]>(['', ''])
  const [tradeGrade, setTradeGrade] = useState('')
  const [tradeVerdict, setTradeVerdict] = useState('')
  const [tradeFormat, setTradeFormat] = useState('Dynasty')

  const [leagueName, setLeagueName] = useState('')
  const [myRank, setMyRank] = useState<number>(1)
  const [totalTeams, setTotalTeams] = useState<number>(12)
  const [rosterValue, setRosterValue] = useState('')
  const [outlook, setOutlook] = useState('')

  const [playerName, setPlayerName] = useState('')
  const [ownershipPct, setOwnershipPct] = useState<number>(0)
  const [leaguesOwned, setLeaguesOwned] = useState<number>(0)
  const [totalLeagues, setTotalLeagues] = useState<number>(0)
  const [signal, setSignal] = useState('Hold')

  const [waiverPlayer, setWaiverPlayer] = useState('')
  const [recommendation, setRecommendation] = useState('Add')
  const [faabPct, setFaabPct] = useState<number>(0)
  const [waiverReason, setWaiverReason] = useState('')

  const [leagues, setLeagues] = useState<LeagueOption[]>([])
  const [selectedLeagueId, setSelectedLeagueId] = useState('')
  const [rankData, setRankData] = useState<RankSnapshot | null>(null)
  const [rankImported, setRankImported] = useState(false)
  const [legacyUsername, setLegacyUsername] = useState<string | null>(null)

  const rateLimitIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const currentLeague = useMemo(
    () => leagues.find((league) => league.id === selectedLeagueId) ?? null,
    [leagues, selectedLeagueId]
  )

  const platformMeta = useMemo(
    () => PLATFORM_OPTIONS.find((entry) => entry.value === platform) ?? PLATFORM_OPTIONS[0],
    [platform]
  )

  const startRateLimitCountdown = useCallback((seconds: number) => {
    if (rateLimitIntervalRef.current) {
      clearInterval(rateLimitIntervalRef.current)
      rateLimitIntervalRef.current = null
    }

    setRateLimitSecs(seconds)

    rateLimitIntervalRef.current = setInterval(() => {
      setRateLimitSecs((current) => {
        if (current <= 1) {
          if (rateLimitIntervalRef.current) {
            clearInterval(rateLimitIntervalRef.current)
            rateLimitIntervalRef.current = null
          }
          return 0
        }
        return current - 1
      })
    }, 1000)
  }, [])

  useEffect(() => {
    return () => {
      if (rateLimitIntervalRef.current) {
        clearInterval(rateLimitIntervalRef.current)
      }
    }
  }, [])

  const loadRewards = useCallback(async () => {
    try {
      const res = await fetch('/api/legacy/share-reward', { cache: 'no-store' })
      const data = (await res.json().catch(() => ({}))) as Partial<RewardStatus>
      if (typeof data.totalEarned === 'number' && typeof data.unredeemedTokens === 'number' && typeof data.canShareToday === 'boolean') {
        setRewards({
          totalEarned: data.totalEarned,
          unredeemedTokens: data.unredeemedTokens,
          canShareToday: data.canShareToday,
        })
      }
    } catch {
      // Reward status is a convenience layer; fail silently.
    }
  }, [])

  /** True when this share earned today's token; a second share the same day earns nothing. */
  const claimReward = useCallback(async (): Promise<boolean> => {
    if (!result) return false

    try {
      const res = await fetch('/api/legacy/share-reward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leagueId: selectedLeagueId || undefined,
          shareType: activeType,
          shareContent: {
            caption: activeCaption,
            hashtags: result.hashtags,
            shareText: result.share_text,
          },
          platform,
        }),
      })
      const earned = ((await res.json().catch(() => ({}))) as { success?: boolean }).success === true
      await loadRewards()
      return earned
    } catch {
      // Non-fatal. Sharing should still succeed even if token sync fails.
      return false
    }
  }, [activeCaption, activeType, loadRewards, platform, result, selectedLeagueId])

  const copyCaption = useCallback(async () => {
    if (!result) return

    const text = [activeCaption, ...result.hashtags.map((tag) => (tag.startsWith('#') ? tag : `#${tag}`))]
      .filter(Boolean)
      .join('\n')

    try {
      await navigator.clipboard.writeText(text)
    } catch {
      setError(m.clipboardFailed)
      return
    }
    setCopied('copied')
    if (await claimReward()) setCopied('token')
    window.setTimeout(() => setCopied('no'), 2000)
  }, [activeCaption, claimReward, m, result])

  const loadDynastyReport = useCallback(async () => {
    setReportLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/legacy/ai-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(selectedLeagueId ? { leagueId: selectedLeagueId } : {}), language }),
      })
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; report?: DynastyReport; error?: string; message?: string }
      if (data.success && data.report) {
        setReport(data.report)
        setReportExpanded(true)
      } else {
        // The daily cap (429) carries a sentence saying when it resets; prefer it to the bare error word.
        setError(shownRefusal(m, (res.status === 429 && data.message) || data.error, m.reportFailed))
      }
    } catch {
      setError(m.reportFailed)
    } finally {
      setReportLoading(false)
    }
  }, [language, m, selectedLeagueId])

  const generate = useCallback(async () => {
    if (!username.trim() || loading) return

    if (activeType === 'trade') {
      const giving = tradeGiveList.filter((entry) => entry.trim())
      const getting = tradeGetList.filter((entry) => entry.trim())
      if (giving.length === 0 || getting.length === 0) {
        setError(m.needBothSides)
        return
      }
    }

    if (activeType === 'exposure' && !playerName.trim()) {
      setError(m.needStockPlayer)
      return
    }

    if (activeType === 'waiver' && !waiverPlayer.trim()) {
      setError(m.needWaiverPlayer)
      return
    }

    setLoading(true)
    setError(null)
    setResult(null)

    const body: Record<string, unknown> = {
      sleeper_username: username.trim(),
      share_type: activeType,
      style,
      platform,
      language,
    }

    if (activeType === 'legacy' && rankData) {
      body.ranking_preview = {
        career: {
          xp: Number(rankData.careerXp),
          level: rankData.careerLevel,
          tier: rankData.careerTier,
          tier_name: rankData.careerTierName,
        },
      }
    }

    if (activeType === 'trade') {
      body.trade_data = {
        side_a: tradeGiveList.map((entry) => entry.trim()).filter(Boolean),
        side_b: tradeGetList.map((entry) => entry.trim()).filter(Boolean),
        grade: tradeGrade || undefined,
        verdict: tradeVerdict || undefined,
        league_type: tradeFormat,
      }
    }

    if (activeType === 'rankings') {
      body.rankings_data = {
        league_name: leagueName || currentLeague?.name || undefined,
        rank: myRank,
        total_teams: totalTeams,
        roster_value: rosterValue || undefined,
        outlook: outlook || undefined,
      }
    }

    if (activeType === 'exposure') {
      body.exposure_data = {
        player_name: playerName.trim(),
        ownership_pct: ownershipPct,
        leagues_owned: leaguesOwned,
        total_leagues: totalLeagues,
        signal,
      }
    }

    if (activeType === 'waiver') {
      body.waiver_data = {
        player_name: waiverPlayer.trim(),
        recommendation,
        faab_pct: faabPct,
        reason: waiverReason || undefined,
      }
    }

    try {
      const res = await fetch('/api/legacy/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as Partial<ShareResult> & {
        ok?: boolean
        error?: string
        rate_limit?: { retryAfterSec?: number; remaining?: number }
      }

      if (res.status === 429) {
        const secs = data.rate_limit?.retryAfterSec ?? 60
        startRateLimitCountdown(secs)
        setError(m.tooFastError(secs))
        return
      }

      if (!res.ok || !data.ok || !data.caption || !Array.isArray(data.alt_captions) || !Array.isArray(data.hashtags) || !data.platform || !data.style || !data.share_text || !data.rate_limit) {
        setError(shownRefusal(m, data.error, m.captionFailed))
        return
      }

      const nextResult: ShareResult = {
        ok: true,
        caption: data.caption,
        alt_captions: data.alt_captions,
        hashtags: data.hashtags,
        platform: data.platform,
        style: data.style,
        share_text: data.share_text,
        rate_limit: {
          remaining: data.rate_limit.remaining ?? 0,
          retryAfterSec: data.rate_limit.retryAfterSec ?? 0,
        },
      }

      setResult(nextResult)
      setActiveCaption(nextResult.caption)
    } catch {
      setError(m.captionFailed)
    } finally {
      setLoading(false)
    }
  }, [
    activeType,
    currentLeague?.name,
    faabPct,
    language,
    loading,
    m,
    myRank,
    outlook,
    ownershipPct,
    platform,
    playerName,
    rankData,
    recommendation,
    rosterValue,
    signal,
    startRateLimitCountdown,
    style,
    totalLeagues,
    totalTeams,
    tradeFormat,
    tradeGetList,
    tradeGiveList,
    tradeGrade,
    tradeVerdict,
    username,
    waiverPlayer,
    waiverReason,
    leaguesOwned,
    leagueName,
  ])

  useEffect(() => {
    if (status !== 'authenticated') return

    let cancelled = false

    async function loadContext() {
      try {
        const [rankRes, leaguesRes] = await Promise.all([
          fetch('/api/user/rank', { cache: 'no-store' }),
          fetch('/api/league/list', { cache: 'no-store' }),
        ])

        const rankPayload = (await rankRes.json().catch(() => ({}))) as RankResponse
        const leaguePayload = (await leaguesRes.json().catch(() => ({}))) as {
          leagues?: Array<{
            id?: string
            name?: string
            platform?: string
            sport?: string
            sport_type?: string
            scoring?: string
            leagueSize?: number
            isDynasty?: boolean
          }>
        }

        if (cancelled) return

        if (rankRes.ok) {
          setRankImported(Boolean(rankPayload.imported && rankPayload.rank))
          setRankData(rankPayload.rank ?? null)
          setLegacyUsername(rankPayload.legacyUsername ?? null)
        }

        if (leaguesRes.ok && Array.isArray(leaguePayload.leagues)) {
          const mapped = leaguePayload.leagues
            .map((league) => {
              if (!league.id || !league.name) return null
              return {
                id: league.id,
                name: league.name,
                platform: league.platform ?? 'sleeper',
                sport: league.sport_type ?? league.sport ?? 'NFL',
                scoring: league.scoring ?? 'standard',
                teamCount: league.leagueSize ?? 12,
                isDynasty: league.isDynasty === true,
              } satisfies LeagueOption
            })
            .filter((league): league is LeagueOption => league != null)

          setLeagues(mapped)
          if (!selectedLeagueId && mapped.length > 0) {
            setSelectedLeagueId(mapped[0].id)
          }
        }
      } catch {
        // Optional context only.
      }
    }

    void loadContext()
    void loadRewards()

    return () => {
      cancelled = true
    }
  }, [loadRewards, selectedLeagueId, status])

  // Ours until the reader types: the linked Sleeper name arrives after the login's own name, and the
  // server writes for that account only.
  useEffect(() => {
    if (usernameTyped.current) return
    const own =
      legacyUsername?.trim() ||
      session?.user?.name?.trim() ||
      session?.user?.email?.split('@')[0]?.trim() ||
      ''
    if (own) setUsername(own)
  }, [legacyUsername, session?.user?.email, session?.user?.name])

  useEffect(() => {
    if (!currentLeague) return
    if (activeType === 'rankings' && !leagueName.trim()) {
      setLeagueName(currentLeague.name)
      setTotalTeams(currentLeague.teamCount || 12)
      if (!outlook.trim() && currentLeague.isDynasty) {
        setOutlook(m.dynastyContender)
      }
    }
  }, [activeType, currentLeague, leagueName, m, outlook])

  if (status === 'loading') {
    return <div className="min-h-screen bg-[#07071a]" />
  }

  if (status === 'unauthenticated') {
    return <LoginRequiredState />
  }

  return (
    <>
      <LandingToolVisitTracker path="/career-share" toolName="Career Share" />
      <EngagementEventTracker
        eventType="ai_used"
        oncePerDayKey="tool_career_share"
        meta={{ product: 'legacy' }}
      />

      <div className="min-h-screen bg-[#07071a] text-white">
        <div className="sticky top-0 z-20 border-b border-white/6 bg-[#07071a]/90 backdrop-blur-xl">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
            <div>
              <div className="mb-0.5 text-xs font-bold uppercase tracking-widest text-violet-400">Chimmy</div>
              <h1 className="text-xl font-black text-white">{m.title}</h1>
              <p className="mt-0.5 text-xs text-white/40">
                {m.intro}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Link
                href="/tools-hub"
                className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-bold text-white/60 hover:border-white/20 hover:text-white"
              >
                {m.back}
              </Link>
              {rewards ? (
                <div className="flex items-center gap-3">
                  <div className="rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-2 text-center">
                    <div className="text-lg font-black text-yellow-400">{rewards.unredeemedTokens}</div>
                    <div className="text-[11px] uppercase tracking-wide text-yellow-400/60">{m.tokens}</div>
                  </div>
                  {!rewards.canShareToday ? <div className="text-[11px] text-white/30">{m.tokenToday}</div> : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mx-auto max-w-5xl px-4 py-4 sm:px-6">
          <div className="flex gap-2 overflow-x-auto pb-2">
            {SHARE_TABS.map((tab) => (
              <button
                key={tab.type}
                type="button"
                onClick={() => {
                  setActiveType(tab.type)
                  setResult(null)
                  setError(null)
                }}
                className={`shrink-0 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-bold transition-all ${
                  activeType === tab.type
                    ? 'bg-gradient-to-r from-violet-500 to-cyan-500 text-white shadow-lg'
                    : 'bg-white/6 text-white/50 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="mr-2">{tab.icon}</span>
                <span>{wordFor(m, `tab_${tab.type}`, tab.type)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mx-auto max-w-5xl px-4 pb-10 sm:px-6">
          <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
            <div className="space-y-4">
              {leagues.length > 0 ? (
                <div className="rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                  <label className="mb-2 block text-[11px] font-bold uppercase tracking-widest text-white/40">
                    {m.league}
                  </label>
                  <select
                    value={selectedLeagueId}
                    onChange={(event) => setSelectedLeagueId(event.target.value)}
                    className="w-full rounded-xl border border-white/8 bg-[#0a0a1a] px-3 py-2 text-sm text-white focus:border-cyan-500/40 focus:outline-none"
                  >
                    <option value="">{m.noLeague}</option>
                    {leagues.map((league) => (
                      <option key={league.id} value={league.id}>
                        {league.name} · {league.platform} · {league.sport}
                      </option>
                    ))}
                  </select>
                  {currentLeague ? (
                    <p className="mt-2 text-[11px] leading-relaxed text-white/35">
                      {m.leagueLine(currentLeague.teamCount, scoringFormatText(currentLeague.scoring, language), currentLeague.isDynasty)}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                <label className="mb-2 block text-[11px] font-bold uppercase tracking-widest text-white/40">
                  {m.username}
                </label>
                <input
                  value={username}
                  onChange={(event) => {
                    usernameTyped.current = true
                    setUsername(event.target.value)
                  }}
                  placeholder={m.usernamePlaceholder}
                  className="w-full border-b border-white/10 bg-transparent pb-1 text-sm text-white placeholder:text-white/20 focus:outline-none"
                />
                <p className="mt-2 text-[11px] leading-relaxed text-white/30">
                  {m.usernameNote}
                </p>
              </div>

              {activeType === 'legacy' ? (
                <div className="space-y-4 rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-white/40">{m.careerData}</p>
                  <p className="text-[11px] leading-relaxed text-white/30">
                    {m.careerDataNote}
                  </p>

                  {rankImported && rankData ? (
                    <div className="rounded-xl bg-white/3 p-3 text-[11px] text-white/60">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="font-bold text-white/80">{rankData.careerTierName}</span>
                        <span className="text-violet-300">{m.level(rankData.careerLevel)}</span>
                      </div>
                      <div>
                        {Number(rankData.careerXp).toLocaleString(getIntlLocale(language))} XP
                        {rankData.aiReportGrade ? ` · ${m.chimmyGradeIs(rankData.aiReportGrade)}` : ''}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-white/3 p-3 text-[11px] text-white/45">
                      {m.noRank}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void loadDynastyReport()}
                    disabled={reportLoading}
                    className="w-full rounded-xl border border-violet-500/30 py-2 text-xs font-bold text-violet-400 transition-all hover:bg-violet-500/10 disabled:opacity-40"
                  >
                    {reportLoading ? m.loadingReport : m.loadReport}
                  </button>

                  {report ? (
                    <div className="rounded-xl bg-white/3 p-3 text-[11px] text-white/60">
                      <div className="mb-1 font-bold text-white/80">{wordFor(m, `window_${report.windowStatus}`, formatWindowStatus(report.windowStatus))}</div>
                      <div>{report.overallOutlook.slice(0, 120)}...</div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeType === 'trade' ? (
                <div className="space-y-4 rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-white/40">{m.tradeDetails}</p>

                  <div>
                    <label className="mb-1.5 block text-[11px] text-white/40">{m.youGive}</label>
                    {tradeGiveList.map((value, index) => (
                      <input
                        key={`give-${index}`}
                        value={value}
                        onChange={(event) =>
                          setTradeGiveList((current) => current.map((entry, entryIndex) => (entryIndex === index ? event.target.value : entry)))
                        }
                        placeholder={m.playerN(index + 1)}
                        className="mb-1.5 w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:border-red-500/50 focus:outline-none"
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => setTradeGiveList((current) => [...current, ''])}
                      className="text-[11px] text-white/30 hover:text-white/60"
                    >
                      {m.addPlayer}
                    </button>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[11px] text-white/40">{m.youGet}</label>
                    {tradeGetList.map((value, index) => (
                      <input
                        key={`get-${index}`}
                        value={value}
                        onChange={(event) =>
                          setTradeGetList((current) => current.map((entry, entryIndex) => (entryIndex === index ? event.target.value : entry)))
                        }
                        placeholder={m.playerN(index + 1)}
                        className="mb-1.5 w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:border-green-500/50 focus:outline-none"
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => setTradeGetList((current) => [...current, ''])}
                      className="text-[11px] text-white/30 hover:text-white/60"
                    >
                      {m.addPlayer}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.chimmyGrade}</label>
                      <input
                        value={tradeGrade}
                        onChange={(event) => setTradeGrade(event.target.value)}
                        placeholder={m.gradePlaceholder}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.format}</label>
                      <select
                        value={tradeFormat}
                        onChange={(event) => setTradeFormat(event.target.value)}
                        className="w-full rounded-xl border border-white/8 bg-[#0c0c1e] px-3 py-2 text-xs text-white focus:outline-none"
                      >
                        {['Dynasty', 'Redraft', 'Keeper'].map((format) => (
                          <option key={format} value={format}>
                            {format}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-white/40">{m.verdict}</label>
                    <input
                      value={tradeVerdict}
                      onChange={(event) => setTradeVerdict(event.target.value)}
                      placeholder={m.verdictPlaceholder}
                      className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              {activeType === 'rankings' ? (
                <div className="space-y-3 rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-white/40">{m.leagueStanding}</p>
                  <input
                    value={leagueName}
                    onChange={(event) => setLeagueName(event.target.value)}
                    placeholder={m.leagueName}
                    className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.myRank}</label>
                      <input
                        type="number"
                        min={1}
                        value={myRank}
                        onChange={(event) => setMyRank(Math.max(1, Number(event.target.value) || 1))}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.totalTeams}</label>
                      <input
                        type="number"
                        min={2}
                        value={totalTeams}
                        onChange={(event) => setTotalTeams(Math.max(2, Number(event.target.value) || 2))}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                  </div>
                  <input
                    value={rosterValue}
                    onChange={(event) => setRosterValue(event.target.value)}
                    placeholder={m.rosterValue}
                    className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                  />
                  <input
                    value={outlook}
                    onChange={(event) => setOutlook(event.target.value)}
                    placeholder={m.outlook}
                    className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                  />
                </div>
              ) : null}

              {activeType === 'exposure' ? (
                <div className="space-y-3 rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-white/40">{m.playerStock}</p>
                  <input
                    value={playerName}
                    onChange={(event) => setPlayerName(event.target.value)}
                    placeholder={m.playerName}
                    className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.ownedPct}</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={ownershipPct}
                        onChange={(event) => setOwnershipPct(Math.max(0, Math.min(100, Number(event.target.value) || 0)))}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.ownedIn}</label>
                      <input
                        type="number"
                        min={0}
                        value={leaguesOwned}
                        onChange={(event) => setLeaguesOwned(Math.max(0, Number(event.target.value) || 0))}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.ownedOf}</label>
                      <input
                        type="number"
                        min={1}
                        value={totalLeagues}
                        onChange={(event) => setTotalLeagues(Math.max(1, Number(event.target.value) || 1))}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] text-white/40">{m.signal}</label>
                    <div className="flex flex-wrap gap-2">
                      {['Buy', 'Hold', 'Sell', 'Buy Low', 'Sell High'].map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setSignal(option)}
                          className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                            signal === option ? 'bg-cyan-500 text-black' : 'bg-white/6 text-white/50 hover:bg-white/10'
                          }`}
                        >
                          {wordFor(m, `signal_${option}`, option)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {activeType === 'waiver' ? (
                <div className="space-y-3 rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-white/40">{m.waiverPick}</p>
                  <input
                    value={waiverPlayer}
                    onChange={(event) => setWaiverPlayer(event.target.value)}
                    placeholder={m.playerName}
                    className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.action}</label>
                      <select
                        value={recommendation}
                        onChange={(event) => setRecommendation(event.target.value)}
                        className="w-full rounded-xl border border-white/8 bg-[#0c0c1e] px-3 py-2 text-xs text-white focus:outline-none"
                      >
                        {['Add', 'Drop', 'Stream', 'Stash', 'Start', 'Sit'].map((action) => (
                          <option key={action} value={action}>
                            {wordFor(m, `action_${action}`, action)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/40">{m.faabPct}</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={faabPct}
                        onChange={(event) => setFaabPct(Math.max(0, Math.min(100, Number(event.target.value) || 0)))}
                        className="w-full rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                  </div>
                  <textarea
                    value={waiverReason}
                    onChange={(event) => setWaiverReason(event.target.value)}
                    rows={3}
                    placeholder={m.waiverWhy}
                    className="w-full resize-none rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-white placeholder:text-white/20 focus:outline-none"
                  />
                </div>
              ) : null}

              <div className="rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                <p className="mb-3 text-[11px] font-bold uppercase tracking-widest text-white/40">{m.captionStyle}</p>
                <div className="grid grid-cols-2 gap-2">
                  {STYLE_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setStyle(option.value)}
                      className={`rounded-xl py-2 text-xs font-bold transition-all ${
                        style === option.value
                          ? 'border border-violet-500/40 bg-violet-500/20 text-violet-300'
                          : 'bg-white/4 text-white/50 hover:bg-white/8'
                      }`}
                    >
                      {option.icon} {wordFor(m, `style_${option.value}`, option.value)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                <p className="mb-3 text-[11px] font-bold uppercase tracking-widest text-white/40">{m.platform}</p>
                <div className="grid grid-cols-2 gap-2">
                  {PLATFORM_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setPlatform(option.value)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                        platform === option.value
                          ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                          : 'border-white/8 bg-white/3 text-white/50 hover:border-white/20 hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-bold">{option.label}</div>
                      <div className="mt-0.5 text-[11px] opacity-50">{m.chars(option.limit)}</div>
                    </button>
                  ))}
                </div>
              </div>

              {error ? (
                <div className="flex items-center gap-2 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-xs text-red-300">
                  ⚠️ {error}
                  <button type="button" onClick={() => setError(null)} className="ml-auto text-red-400 hover:text-red-300">
                    ✕
                  </button>
                </div>
              ) : null}

              {rateLimitSecs > 0 ? (
                <div className="rounded-2xl border border-yellow-500/20 bg-yellow-500/10 p-4 text-center text-xs text-yellow-300">
                  ⏱ {m.tooFast(rateLimitSecs)}
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => void generate()}
                disabled={!username.trim() || loading || rateLimitSecs > 0}
                className="w-full rounded-2xl py-4 text-sm font-black transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-30"
                style={{
                  background: 'linear-gradient(135deg, #7c3aed, #0891b2)',
                  boxShadow: !username.trim() || loading ? 'none' : '0 8px 32px rgba(124,58,237,0.35)',
                }}
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeDasharray="40" strokeDashoffset="10" />
                    </svg>
                    {m.writing}
                  </span>
                ) : (
                  m.generate
                )}
              </button>
            </div>

            <div className="space-y-5">
              {activeType === 'legacy' || report || reportLoading ? (
                <div className="rounded-2xl border border-cyan-500/20 bg-[#0c0c1e]">
                  <button
                    type="button"
                    onClick={() => setReportExpanded((current) => !current)}
                    className="flex w-full items-center justify-between gap-3 p-5 text-left"
                  >
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-widest text-cyan-400">{m.reportTitle}</p>
                      <p className="mt-1 text-xs text-white/35">
                        {m.reportNote}
                      </p>
                    </div>
                    {reportExpanded ? <ChevronUp className="h-4 w-4 text-white/45" /> : <ChevronDown className="h-4 w-4 text-white/45" />}
                  </button>

                  {reportExpanded ? (
                    <div className="border-t border-white/6 px-5 pb-5 pt-4">
                      {!report && !reportLoading ? (
                        <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-sm text-white/45">
                          {m.reportEmpty}
                        </div>
                      ) : null}

                      {reportLoading ? (
                        <div className="rounded-xl border border-white/8 bg-white/[0.03] p-5 text-sm text-white/50">
                          {m.reportLoading}
                        </div>
                      ) : null}

                      {report ? (
                        <div className="space-y-4">
                          <p className="text-sm leading-relaxed text-white/70">{report.overallOutlook}</p>

                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-xl border px-3 py-1.5 text-xs font-black ${
                                report.windowStatus === 'READY_TO_COMPETE'
                                  ? 'border-green-500/30 bg-green-500/20 text-green-300'
                                  : report.windowStatus === 'REBUILDING'
                                    ? 'border-blue-500/30 bg-blue-500/20 text-blue-300'
                                    : 'border-yellow-500/30 bg-yellow-500/20 text-yellow-300'
                              }`}
                            >
                              {wordFor(m, `window_${report.windowStatus}`, formatWindowStatus(report.windowStatus))}
                            </span>
                            <span className="text-xs text-white/40">{m.confidence(report.confidenceScore)}</span>
                            {report.projected3YearRank ? (
                              <span className="text-xs text-white/40">{m.threeYear(report.projected3YearRank)}</span>
                            ) : null}
                          </div>

                          {report.topDynastyAssets.length > 0 ? (
                            <div>
                              <p className="mb-2 text-[11px] uppercase tracking-widest text-white/30">{m.topAssets}</p>
                              <div className="space-y-2">
                                {report.topDynastyAssets.slice(0, 3).map((asset) => (
                                  <div key={`${asset.name}-${asset.dynastyTier}`} className="rounded-xl bg-white/3 px-3 py-3">
                                    <div className="flex items-center gap-2">
                                      <span className="rounded-lg bg-cyan-500/10 px-2 py-0.5 text-[11px] font-black uppercase text-cyan-300">
                                        {wordFor(m, `tier_${asset.dynastyTier}`, asset.dynastyTier)}
                                      </span>
                                      <span className="text-xs font-semibold text-white/85">{asset.name}</span>
                                    </div>
                                    <p className="mt-2 text-xs leading-5 text-white/55">{asset.reason}</p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}

                          {report.keyRecommendations.length > 0 ? (
                            <div>
                              <p className="mb-2 text-[11px] uppercase tracking-widest text-white/30">{m.keyMoves}</p>
                              <div className="space-y-2">
                                {report.keyRecommendations.map((recommendationItem, index) => (
                                  <div key={`${recommendationItem}-${index}`} className="flex gap-2 text-xs text-white/60">
                                    <span className="mt-1 text-cyan-400">→</span>
                                    <span>{recommendationItem}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {!result && !loading ? (
                <div className="rounded-3xl border border-dashed border-white/15 bg-transparent p-12 text-center">
                  <div className="mb-4 text-5xl">🚀</div>
                  <h3 className="mb-2 text-lg font-bold text-white">{m.emptyTitle}</h3>
                  <p className="mx-auto max-w-sm text-sm text-white/40">
                    {m.emptyBody}
                  </p>
                  <div className="mx-auto mt-6 grid max-w-xs grid-cols-2 gap-3 text-xs text-white/30">
                    <div className="flex items-center gap-2">
                      <span>🏆</span>
                      <span>{m.emptyRank}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span>⚔️</span>
                      <span>{m.emptyTrade}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span>📊</span>
                      <span>{m.emptyStanding}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span>📈</span>
                      <span>{m.emptyPlayers}</span>
                    </div>
                  </div>
                </div>
              ) : null}

              {loading ? (
                <div className="rounded-2xl border border-white/8 bg-[#0c0c1e] p-8 text-center">
                  <div className="mb-6 flex items-center justify-center gap-1.5">
                    {[0, 1, 2].map((index) => (
                      <div
                        key={index}
                        className="h-2 w-2 animate-bounce rounded-full bg-violet-500"
                        style={{ animationDelay: `${index * 150}ms` }}
                      />
                    ))}
                  </div>
                  <p className="text-sm text-white/60">{m.writingCaption}</p>
                </div>
              ) : null}

              {result ? (
                <>
                  <div className="overflow-hidden rounded-3xl border border-violet-500/30 bg-[#0c0c1e]">
                    <div className="h-0.5 w-full bg-gradient-to-r from-violet-500 via-cyan-500 to-violet-500" />
                    <div className="p-6">
                      <div className="mb-4 flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-widest text-violet-400">{m.generated}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-white/30">
                            {activeCaption.length}/{m.chars(platformMeta.limit)}
                          </span>
                          {result.rate_limit.remaining > 0 ? (
                            <span className="text-[11px] text-white/25">{m.left(result.rate_limit.remaining)}</span>
                          ) : null}
                        </div>
                      </div>

                      <textarea
                        value={activeCaption}
                        onChange={(event) => setActiveCaption(event.target.value)}
                        rows={5}
                        className="mb-4 w-full resize-none rounded-xl border border-white/8 bg-white/4 px-4 py-3 text-sm leading-relaxed text-white focus:border-violet-500/40 focus:outline-none"
                      />

                      {result.hashtags.length > 0 ? (
                        <div className="mb-5 flex flex-wrap gap-1.5">
                          {result.hashtags.map((hashtag, index) => (
                            <span
                              key={`${hashtag}-${index}`}
                              className="rounded-full border border-cyan-500/20 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-400"
                            >
                              {hashtag.startsWith('#') ? hashtag : `#${hashtag}`}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          onClick={() => void copyCaption()}
                          className="flex-1 rounded-xl py-3 text-sm font-bold transition-all"
                          style={{
                            background: copied !== 'no' ? '#10b981' : 'linear-gradient(135deg, #7c3aed, #0891b2)',
                            color: 'white',
                          }}
                        >
                          {copied === 'token' ? m.copiedToken : copied === 'copied' ? m.copied : m.copy}
                        </button>

                        {platform === 'x' ? (
                          <a
                            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent([activeCaption, ...result.hashtags.map((tag) => (tag.startsWith('#') ? tag : `#${tag}`))].join('\n'))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => void claimReward()}
                            className="rounded-xl bg-white/8 px-4 py-3 text-sm font-bold text-white/70 transition-all hover:bg-white/15 hover:text-white"
                          >
                            {m.postToX}
                          </a>
                        ) : (
                          <div className="flex items-center rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs text-white/45">
                            {m.pasteInto(platformMeta.label)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {result.alt_captions.length > 0 ? (
                    <div className="rounded-2xl border border-white/8 bg-[#0c0c1e] p-5">
                      <p className="mb-3 text-[11px] font-bold uppercase tracking-widest text-white/30">{m.alternates}</p>
                      <div className="space-y-3">
                        {result.alt_captions.map((caption, index) => (
                          <button
                            key={`${caption}-${index}`}
                            type="button"
                            onClick={() => setActiveCaption(caption)}
                            className={`w-full rounded-xl border px-4 py-3 text-left text-xs leading-relaxed transition-all ${
                              activeCaption === caption
                                ? 'border-violet-500/40 bg-violet-500/10 text-white'
                                : 'border-white/8 bg-white/2 text-white/60 hover:border-white/20 hover:text-white'
                            }`}
                          >
                            {caption}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] text-white/25">{m.alternatesNote}</p>
                    </div>
                  ) : null}

                  {rewards ? (
                    <div className="rounded-2xl border border-yellow-500/20 bg-yellow-500/5 p-5">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="mb-0.5 text-[11px] font-bold uppercase tracking-widest text-yellow-400">{m.shareTokens}</p>
                          <p className="text-xs text-white/40">{m.earnOnCopy}</p>
                        </div>
                        <div className="text-center">
                          <div className="text-2xl font-black text-yellow-400">{rewards.unredeemedTokens}</div>
                          <div className="text-[11px] text-yellow-400/60">{m.available}</div>
                        </div>
                      </div>
                      {!rewards.canShareToday ? (
                        <p className="mt-3 flex items-center gap-1 text-[11px] text-green-400">
                          {m.alreadyEarned}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : null}

              {!result && rewards ? (
                <div className="rounded-2xl border border-yellow-500/20 bg-yellow-500/5 p-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="mb-0.5 text-[11px] font-bold uppercase tracking-widest text-yellow-400">{m.shareTokens}</p>
                      <p className="text-xs text-white/40">{m.earnOnShare}</p>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-black text-yellow-400">{rewards.unredeemedTokens}</div>
                      <div className="text-[11px] text-yellow-400/60">{m.available}</div>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2 text-[11px] text-white/35">
                    <Sparkles className="h-3.5 w-3.5 text-yellow-300" />
                    <span>{m.totalEarned(rewards.totalEarned)}</span>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
