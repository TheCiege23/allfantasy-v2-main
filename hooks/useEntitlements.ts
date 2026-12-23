"use client"

import { useCallback, useEffect, useState } from "react"
import { FOCUS_REFETCH_THROTTLE_MS } from "@/lib/state-consistency/refresh-triggers"
import { POST_PURCHASE_SYNC_EVENT } from "@/lib/state-consistency/post-purchase-sync-events"
import { addStateRefreshListener } from "@/lib/state-consistency/state-events"
import type { BillingSummary } from "@/lib/subscription/billingSummary"
import type { EntitlementSnapshot } from "@/lib/subscription/EntitlementResolver"
import {
  expandPlansWithBundle,
  hasFeatureAccessForPlans,
  isActiveOrGraceStatus,
} from "@/lib/subscription/feature-access"
import type { SubscriptionFeatureId, SubscriptionPlanId } from "@/lib/subscription/types"

type EntitlementsApiResponse = {
  entitlement?: EntitlementSnapshot
  isAdminBypassAccount?: boolean
  heldSkus?: string[]
  billing?: BillingSummary | null
}

export type EntitlementsState = {
  loading: boolean
  snapshot: EntitlementSnapshot | null
  error: string | null
  hasCommissioner: boolean
  hasPro: boolean
  hasWarRoom: boolean
  /** AF Supreme subscription (inherits AF Pro + AF Commissioner; does NOT include AF Legacy). */
  hasSupreme: boolean
  hasAnyPaid: boolean
  /**
   * True when the plans/status above are a synthetic dev-admin grant (lib/dev-admin/access.ts),
   * not a real Stripe subscription. Mirrors useTokenBalance's isAdminBypassAccount — any surface
   * that renders a plan badge/status off this hook must disclose this, the same way the token
   * balance widget already discloses its own synthetic value.
   */
  isAdminBypassAccount: boolean
  /** Live subscription SKUs (e.g. `af_pro_monthly`), any store. Empty until loaded or on a failed read. */
  heldSkus: string[]
  /**
   * Each subscription as it is — plan, store, state, end date (lib/subscription/billingSummary.ts).
   * `plans`/`status` above are one merged answer for gating: a past-due plan is not in them at all.
   * null until loaded, and when the server could not read it — "unknown", never "none".
   */
  billing: BillingSummary | null
}

const INITIAL_STATE: EntitlementsState = {
  loading: true,
  snapshot: null,
  error: null,
  hasCommissioner: false,
  hasPro: false,
  hasWarRoom: false,
  hasSupreme: false,
  hasAnyPaid: false,
  isAdminBypassAccount: false,
  heldSkus: [],
  billing: null,
}

function computeFlags(
  snap: EntitlementSnapshot,
  isAdminBypassAccount: boolean,
  heldSkus: string[] = [],
  billing: BillingSummary | null = null
): Omit<EntitlementsState, "loading" | "error"> {
  const plans = snap.plans ?? []
  const isActive = isActiveOrGraceStatus(snap.status)
  const expanded = expandPlansWithBundle(plans as SubscriptionPlanId[])
  return {
    snapshot: snap,
    hasCommissioner:
      isActive && expanded.includes("commissioner"),
    hasPro: isActive && expanded.includes("pro"),
    hasWarRoom: isActive && expanded.includes("war_room"),
    hasSupreme: isActive && plans.includes("supreme"),
    hasAnyPaid: isActive && plans.length > 0,
    isAdminBypassAccount,
    heldSkus,
    billing,
  }
}

export function useEntitlements() {
  const [state, setState] = useState<EntitlementsState>(INITIAL_STATE)

  const refresh = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const res = await fetch("/api/subscription/entitlements", { cache: "no-store" })
      if (!res.ok) throw new Error("Failed to load entitlements")
      const data = (await res.json()) as EntitlementsApiResponse
      const snap = data.entitlement
      const isAdminBypassAccount = Boolean(data.isAdminBypassAccount)
      if (!snap) {
        setState({
          ...INITIAL_STATE,
          isAdminBypassAccount,
          loading: false,
          error: null,
        })
        return
      }
      setState({
        ...computeFlags(
          snap,
          isAdminBypassAccount,
          Array.isArray(data.heldSkus) ? data.heldSkus : [],
          data.billing && Array.isArray(data.billing.lines) ? data.billing : null
        ),
        loading: false,
        error: null,
      })
    } catch (err) {
      setState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : "Unknown error",
      }))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onPostPurchaseSync = () => {
      void refresh()
    }
    window.addEventListener(POST_PURCHASE_SYNC_EVENT, onPostPurchaseSync as EventListener)
    return () =>
      window.removeEventListener(POST_PURCHASE_SYNC_EVENT, onPostPurchaseSync as EventListener)
  }, [refresh])

  useEffect(
    () => addStateRefreshListener(["subscriptions", "auth", "all"], () => void refresh()),
    [refresh]
  )

  useEffect(() => {
    let last = 0
    const onForeground = () => {
      const now = Date.now()
      if (now - last < FOCUS_REFETCH_THROTTLE_MS) return
      last = now
      void refresh()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return
      onForeground()
    }
    window.addEventListener("focus", onForeground)
    window.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      window.removeEventListener("focus", onForeground)
      window.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [refresh])

  const canUse = useCallback(
    (featureId: SubscriptionFeatureId): boolean => {
      const snap = state.snapshot
      if (!snap) return false
      return hasFeatureAccessForPlans(
        snap.plans as SubscriptionPlanId[],
        snap.status,
        featureId
      )
    },
    [state.snapshot]
  )

  return { ...state, refresh, canUse }
}
