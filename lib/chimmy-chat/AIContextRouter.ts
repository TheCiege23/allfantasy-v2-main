import type { AIChatContext } from "./types"
import { resolveSportForAIChat } from "./SportAIChatResolver"

type SearchParamReader = {
  get: (name: string) => string | null
}

export const CHIMMY_CHAT_PATH = "/chimmy/chat"

type MessageTab = "dm" | "groups" | "ai"

function readNumberParam(value: string | null): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function resolveMessagesTab(tab?: string | null): MessageTab {
  if (tab === "groups") return "groups"
  if (tab === "ai") return "ai"
  return "dm"
}

export function readAIContextFromSearchParams(
  searchParams: SearchParamReader | null | undefined
): AIChatContext {
  const prompt = searchParams?.get("prompt")?.trim()
  const leagueId = searchParams?.get("leagueId")?.trim()
  const leagueName = searchParams?.get("leagueName")?.trim()
  const sleeperUsername = searchParams?.get("sleeperUsername")?.trim()
  const teamId = searchParams?.get("teamId")?.trim()
  const sport = resolveSportForAIChat(searchParams?.get("sport") ?? null, null)
  const insightTypeRaw = searchParams?.get("insightType")?.trim()
  const source = searchParams?.get("source")?.trim()
  const conversationId = searchParams?.get("conversationId")?.trim()
  const privateModeRaw = searchParams?.get("privateMode")?.trim().toLowerCase()
  const targetUsername = searchParams?.get("targetUsername")?.trim()
  const strategyMode = searchParams?.get("strategyMode")?.trim()

  const insightType =
    insightTypeRaw === "matchup" ||
    insightTypeRaw === "playoff" ||
    insightTypeRaw === "dynasty" ||
    insightTypeRaw === "trade" ||
    insightTypeRaw === "waiver" ||
    insightTypeRaw === "draft"
      ? insightTypeRaw
      : undefined

  return {
    prompt: prompt || undefined,
    leagueId: leagueId || undefined,
    leagueName: leagueName || undefined,
    sleeperUsername: sleeperUsername || undefined,
    insightType,
    teamId: teamId || undefined,
    sport,
    season: readNumberParam(searchParams?.get("season") ?? null),
    week: readNumberParam(searchParams?.get("week") ?? null),
    conversationId: conversationId || undefined,
    privateMode: privateModeRaw === "1" || privateModeRaw === "true" ? true : undefined,
    targetUsername: targetUsername || undefined,
    strategyMode: strategyMode || undefined,
    source: source ? (source as AIChatContext["source"]) : undefined,
  }
}

/**
 * Every "Ask Chimmy" link: the full-page Chimmy, which is the chat drawer's Chimmy tab.
 *
 * Only what that page reads goes in the address (see `app/chimmy/chat/page.tsx`). It pointed at the old
 * inbox (`/messages?tab=ai`) until 2026-12-24; addresses saved before then are translated by
 * `currentChatHref` and redirected in next.config.js.
 */
export function buildAIChatHref(context?: AIChatContext): string {
  const params = new URLSearchParams()
  const prompt = context?.prompt?.trim()
  if (prompt) params.set("prompt", prompt.slice(0, 500))
  if (context?.leagueId) params.set("leagueId", context.leagueId)
  if (context?.insightType) params.set("insightType", context.insightType)
  if (context?.teamId) params.set("teamId", context.teamId)
  if (context?.sport) params.set("sport", context.sport)
  if (typeof context?.season === "number") params.set("season", String(context.season))
  if (typeof context?.week === "number") params.set("week", String(context.week))
  if (context?.source) params.set("source", context.source)
  const query = params.toString()
  return query ? `${CHIMMY_CHAT_PATH}?${query}` : CHIMMY_CHAT_PATH
}
