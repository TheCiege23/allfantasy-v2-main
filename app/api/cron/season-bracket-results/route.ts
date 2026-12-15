import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/app/api/cron/_auth"
import { syncSeasonBracketResults } from "@/lib/playoffs/syncSeasonBracketResults"
import { syncNbaCupTournament } from "@/lib/playoffs/syncNbaCupTournament"
import { syncNflPlayoffs } from "@/lib/playoffs/syncNflPlayoffs"
import { sweepBracketExperience } from "@/lib/playoffs/bracketExperienceService"
import { syncCfpOfficialField } from "@/lib/playoffs/syncCfpOfficialField"
import { syncCfpPreview } from "@/lib/playoffs/syncCfpPreview"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const SYNC_REPORT_STATUS = 200

/**
 * Railway invokes this with POST and CRON_SECRET. NBA Cup automatically publishes
 * schedules and results when apply=true. CFP retains its existing opt-in guard.
 *
 * A sync that ran but did not succeed answers 200 with `ok: false` and the reason in
 * the body. It used to answer 502, and Cloudflare replaces an origin 502 with its own
 * HTML error page, so the reason never reached the caller. The cron script reads `ok`.
 */
export async function POST(request: NextRequest) {
  if (!requireCronAuth(request, "CRON_SECRET")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  const sport = body.sport === "ncaaf" || body.sport === "nba_cup" || body.sport === "nfl" ? body.sport : null
  const season = body.season == null ? new Date().getUTCFullYear() : Number(body.season)
  if (!sport || !Number.isInteger(season) || season < 2024 || season > 2100) {
    return NextResponse.json({ error: "Valid tournament and season required." }, { status: 400 })
  }
  if (sport === "nfl") {
    // Outside January-February this returns before any provider call (nflPostseasonWindowOpen).
    const result = await syncNflPlayoffs({ season, apply: body.apply === true })
    const experience = body.apply === true && result.applied
      ? await sweepBracketExperience(sport, season).catch(() => ({ failures: 1, processed: 0, alerts: 0 }))
      : null
    return NextResponse.json({ ok: result.failures.length === 0 && !experience?.failures, ...result, experience }, { status: SYNC_REPORT_STATUS })
  }
  if (sport === "nba_cup") {
    const result = await syncNbaCupTournament({ season, apply: body.apply === true })
    const experience = body.apply === true ? await sweepBracketExperience(sport, season).catch(() => ({ failures: 1, processed: 0, alerts: 0 })) : null
    return NextResponse.json({ ok: result.failures.length === 0 && !experience?.failures, ...result, experience }, { status: SYNC_REPORT_STATUS })
  }
  const apply = process.env.BRACKET_AUTO_RESULT_SYNC_ENABLED === "true" && body.apply === true
  const preview = await syncCfpPreview({ season, apply: body.apply === true }).catch(() => ({ status: "unavailable" }))
  const officialField = await syncCfpOfficialField({ season, apply: body.apply === true })
  const result = await syncSeasonBracketResults({ sport, season, apply })
  const experience = apply ? await sweepBracketExperience(sport, season).catch(() => ({ failures: 1, processed: 0, alerts: 0 })) : null
  return NextResponse.json({ ok: officialField.ok && !experience?.failures, ...result, officialField, preview, experience }, { status: SYNC_REPORT_STATUS })
}
