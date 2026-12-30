"use client"
import { useEffect } from "react"
import { isAdOptOutClient } from "@/lib/privacy/adMeasurementOptOut"

function blocked() {
  return navigator.doNotTrack === "1" || isAdOptOutClient()
}

function rememberReferral() {
  try {
    const url = new URL(location.href)
    const id = url.searchParams.get("gooby_ref")
    const optOut = blocked()
    if (optOut || (id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))) {
      document.cookie = "__Host-gooby_ref=" + (optOut ? "" : id) +
        "; Secure; SameSite=Lax; Path=/; Max-Age=" + (optOut ? 0 : 2592000)
    }
    if (id) {
      url.searchParams.delete("gooby_ref")
      history.replaceState(history.state, "", url.href)
    }
  } catch { /* disabled cookies must not interrupt the visit */ }
}

export default function GoobyReferral() {
  useEffect(rememberReferral, [])
  return null
}
