import type { PlanFamilyKey } from "@/lib/monetization/planIncludes"
import { planDisplayNameForSku } from "@/lib/monetization/planPresentation"
import type { BillingSummary } from "@/lib/subscription/billingSummary"

/** The parts of `useEntitlements` a plan label is made from. Loose on purpose: a partial answer still labels. */
type PlanSource = {
  hasAnyPaid?: boolean
  hasSupreme?: boolean
  hasCommissioner?: boolean
  hasPro?: boolean
  hasWarRoom?: boolean
  snapshot?: { plans?: readonly string[] | null } | null
  billing?: BillingSummary | null
}

export type PlanSummary = {
  /** Plans that unlock features right now, top plan first. Empty on the free plan. */
  liveNames: string[]
  /** The same plans as catalog families, for "what your plan includes". */
  liveFamilies: PlanFamilyKey[]
  /** Plans whose payment failed and that are paused: they unlock nothing, and they are still a subscription. */
  pastDueNames: string[]
  /** One name for a chip — the top live plan, else the paused one. null means the free plan. */
  topName: string | null
}

/**
 * The plan names Settings shows, worked out ONCE.
 *
 * ⚠ THIS WAS THREE COPIES OF ONE LADDER — the sidebar and hub, the Billing tab, and the Account tab
 * each had their own `hasSupreme ? … : hasCommissioner ? …` — and all three shared the same two
 * holes. A subscriber whose payment failed has no live plan, so every one of them said "Free" to
 * someone still being billed. And AF Enterprise is granted rather than sold, sits outside the ladder,
 * and read as "Free" in two places and as a blank in the third.
 */
export function summarizePlans(ents: PlanSource): PlanSummary {
  const liveNames: string[] = []
  const liveFamilies: PlanFamilyKey[] = []
  if (ents.hasAnyPaid) {
    // Supreme carries the other three, so it is the one name.
    if (ents.hasSupreme) {
      liveNames.push("AF Supreme")
      liveFamilies.push("af_supreme")
    } else {
      if (ents.hasCommissioner) {
        liveNames.push("AF Commissioner")
        liveFamilies.push("af_commissioner")
      }
      if (ents.hasPro) {
        liveNames.push("AF Pro")
        liveFamilies.push("af_pro")
      }
      if (ents.hasWarRoom) {
        liveNames.push("AF Legacy")
        liveFamilies.push("af_war_room")
      }
    }
    if ((ents.snapshot?.plans ?? []).includes("enterprise")) liveNames.push("AF Enterprise")
  }
  const pastDueNames = Array.from(
    new Set(
      (ents.billing?.lines ?? [])
        .filter((line) => line.state === "past_due")
        .map((line) => planDisplayNameForSku(line.planFamily))
        .filter((name): name is string => Boolean(name)),
    ),
  )
  return { liveNames, liveFamilies, pastDueNames, topName: liveNames[0] ?? pastDueNames[0] ?? null }
}
