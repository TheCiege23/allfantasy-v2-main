'use client'

/**
 * The universe page every member sees: standings, forum and Chimmy for the whole universe.
 *
 * The owner's control room is a different page, /zombie/universe/[id] (renewal, the feeder grid, each league's
 * commissioner tools). The two used to read as duplicates (Zombie audit, P1 item 8). They are not: this one is
 * for every manager in the universe, the other is owner-only. This page links the owner to the hub, and the hub
 * links back here.
 *
 * Until 2026-12-12 this page also drew outbreak counts (from the owner-only hub API, so 0 for every member),
 * tier lanes (filtered on fields /api/zombie/universe never sends, so 0 everywhere) and a "Movement Stakes"
 * card of design notes. Those are gone; the standings tab already shows each tier's teams and statuses.
 */

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { BarChart3, ChevronLeft, MessageSquare, Settings2, Sparkles } from 'lucide-react'
import { ZombieUniverseStandingsClient } from '@/components/zombie/ZombieUniverseStandingsClient'
import { ZombieUniverseForumClient } from '@/components/zombie/ZombieUniverseForumClient'
import { ZombieUniverseAIPanel } from '@/components/zombie/ZombieUniverseAIPanel'

type Tab = 'standings' | 'forum' | 'ai'

const TABS: Array<{ id: Tab; label: string; icon: typeof BarChart3 }> = [
  { id: 'standings', label: 'Standings', icon: BarChart3 },
  { id: 'forum', label: 'Forum', icon: MessageSquare },
  { id: 'ai', label: 'Chimmy', icon: Sparkles },
]

export default function ZombieUniverseHomePage() {
  const params = useParams<{ universeId: string }>() ?? ({} as { universeId: string })
  const universeId = params?.universeId ?? ''
  const [tab, setTab] = useState<Tab>('standings')
  const [name, setName] = useState<string | null>(null)
  const [isOwner, setIsOwner] = useState(false)

  useEffect(() => {
    if (!universeId) return
    let active = true
    const id = encodeURIComponent(universeId)
    void (async () => {
      const [mainRes, hubRes] = await Promise.all([
        fetch(`/api/zombie/universe?universeId=${id}`, { cache: 'no-store' }).catch(() => null),
        // Owner-only: a 200 here is what says this viewer owns the universe.
        fetch(`/api/zombie/universe-hub?universeId=${id}`, { cache: 'no-store' }).catch(() => null),
      ])
      if (!active) return
      const main = mainRes?.ok ? ((await mainRes.json()) as { universe?: { name?: string } }) : null
      setName(main?.universe?.name ?? null)
      setIsOwner(Boolean(hubRes?.ok))
    })()
    return () => {
      active = false
    }
  }, [universeId])

  const id = encodeURIComponent(universeId)

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href="/app/zombie-universe" className="inline-flex min-h-[44px] items-center gap-2 text-sm text-white/70 hover:text-white">
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Universes
        </Link>
        {isOwner ? (
          <Link
            href={`/zombie/universe/${id}`}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 text-sm font-semibold text-amber-100 hover:bg-amber-500/15"
            data-testid="zombie-universe-hub-link"
          >
            <Settings2 className="h-4 w-4" aria-hidden />
            Commissioner hub
          </Link>
        ) : null}
      </div>

      <header>
        <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-rose-200/80">Zombie universe</p>
        <h1 className="mt-1 text-3xl font-black tracking-tight text-white sm:text-4xl">{name ?? 'Zombie Universe'}</h1>
      </header>

      <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Universe sections">
        {TABS.map(({ id: tabId, label, icon: Icon }) => (
          <button
            key={tabId}
            type="button"
            role="tab"
            aria-selected={tab === tabId}
            onClick={() => setTab(tabId)}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-medium transition ${
              tab === tabId
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-100'
                : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      <section className="mt-4 rounded-[28px] border border-white/10 bg-[linear-gradient(180deg,rgba(18,20,27,0.96),rgba(10,11,15,0.98))] p-3 sm:p-5">
        {tab === 'standings' && universeId && <ZombieUniverseStandingsClient universeId={universeId} />}
        {tab === 'forum' && universeId && <ZombieUniverseForumClient universeId={universeId} />}
        {tab === 'ai' && universeId && <ZombieUniverseAIPanel universeId={universeId} />}
      </section>
    </main>
  )
}
