"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"

type AdminView = "overview" | "audience" | "revenue" | "operations" | "data"

const views: { id: AdminView; label: string; description: string }[] = [
  { id: "overview", label: "Overview", description: "What needs attention right now" },
  { id: "audience", label: "People & growth", description: "Who is joining, confirming, and returning?" },
  { id: "revenue", label: "Revenue", description: "What is earning, and what is only usage?" },
  { id: "operations", label: "Product operations", description: "Which capabilities are ready or need work?" },
  { id: "data", label: "Data & reliability", description: "Are the jobs configured and writing fresh data?" },
]

const anchorViews: Record<string, AdminView> = {
  overview: "overview",
  growth: "audience",
  traffic: "audience",
  "user-search": "audience",
  "email-center": "audience",
  "social-campaigns": "audience",
  "highlight-analytics": "audience",
  waitlist: "audience",
  "beta-invites": "audience",
  "pipeline-freshness": "data",
  "stat-reingest": "data",
  "contract-capture": "data",
  providers: "data",
  "provider-health": "data",
  "production-readiness": "data",
  crons: "data",
  env: "data",
  "sports-os": "operations",
  "ai-panels": "operations",
  "platform-os": "operations",
}

function viewFromHash(hash: string, fallback: AdminView): AdminView {
  const id = decodeURIComponent(hash.replace(/^#/, ""))
  if (id.startsWith("view-")) {
    const view = id.slice(5)
    if (views.some((item) => item.id === view)) return view as AdminView
  }
  return anchorViews[id] ?? fallback
}

/**
 * Put a hash in the address bar without the Next.js router recording it.
 *
 * 🛑 NOT `window.history.replaceState`. Next replaces that method with its own, which records
 * `/admin#view-…` as the page's address. Every `router.refresh()` compares that with the address the page
 * was LOADED on, and when they differ it asks the server for the whole page a second time
 * (`refreshInactiveParallelSegments`, Next 15.5). So after one click on an area, each refresh built /admin
 * twice at once, seen in the logs on 2026-12-26. The browser's own method leaves the router's address alone.
 *
 * Passing `window.history.state` to Next's version, as other screens do, is not enough here: that state is
 * null after a plain `#` link, such as the shortcuts below, and then Next records the address after all.
 */
function writeHash(hash: string) {
  window.History.prototype.replaceState.call(window.history, window.history.state, "", hash)
}

export function AdminWorkspace({
  children,
  initialView = "overview",
}: {
  children: ReactNode
  initialView?: AdminView
}) {
  const [view, setView] = useState<AdminView>(initialView)
  const selected = views.find((item) => item.id === view) ?? views[0]
  /** The hash that belongs in the address bar. */
  const hashRef = useRef("")

  useEffect(() => {
    const syncHash = () => {
      hashRef.current = window.location.hash
      const next = viewFromHash(window.location.hash, initialView)
      setView(next)
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""))
      if (id && !id.startsWith("view-")) {
        const reveal = () => {
          const target = document.getElementById(id)
          let ancestor = target?.parentElement
          while (ancestor) {
            if (ancestor instanceof HTMLDetailsElement) ancestor.open = true
            ancestor = ancestor.parentElement
          }
          target?.scrollIntoView?.({ block: "start" })
        }
        if (window.requestAnimationFrame) window.requestAnimationFrame(reveal)
        else window.setTimeout(reveal, 0)
      }
    }
    syncHash()
    window.addEventListener("hashchange", syncHash)
    return () => window.removeEventListener("hashchange", syncHash)
  }, [initialView])

  // A refresh brings new children, and with them Next writes back the address IT knows, which has no hash.
  // Without this, reloading the page after a refresh would open the wrong area.
  useEffect(() => {
    if (hashRef.current && window.location.hash !== hashRef.current) writeHash(hashRef.current)
  }, [children])

  function selectView(next: AdminView) {
    setView(next)
    hashRef.current = "#view-" + next
    writeHash(hashRef.current)
    document.getElementById("admin-workspace")?.scrollIntoView?.({ block: "start", behavior: "smooth" })
  }

  return (
    <div id="admin-workspace" className="af-cc-workspace" data-view={view}>
      <div className="af-cc-workspace-intro">
        <div>
          <p className="af-cc-eyebrow">Admin workspace</p>
          <h2>{selected.label}</h2>
          <p>{selected.description}</p>
        </div>
        <div className="af-cc-workspace-help">Choose an area to focus on. Detailed reports stay available inside each area.</div>
      </div>
      <nav className="af-cc-workspace-nav" aria-label="Admin areas">
        {views.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={view === item.id}
            className={view === item.id ? "af-cc-workspace-link af-cc-workspace-link--active" : "af-cc-workspace-link"}
            onClick={() => selectView(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {view === "overview" ? (
        <div className="af-cc-shortcuts" aria-label="Common admin tasks">
          <a href="#user-search">Find a user <span aria-hidden="true">→</span></a>
          <a href="#providers">Check providers <span aria-hidden="true">→</span></a>
          <a href="#production-readiness">Review readiness <span aria-hidden="true">→</span></a>
          <a href="#email-center">Open email center <span aria-hidden="true">→</span></a>
        </div>
      ) : null}
      <div className="af-cc-workspace-content">{children}</div>
    </div>
  )
}
