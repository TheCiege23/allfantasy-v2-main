'use client'

import { useCallback, useEffect, useState } from 'react'

type Item = {
  id: string
  platform: string
  sport: string
  providerPlayerId: string
  displayName: string | null
  kind: string
  status: string
  seenCount: number
  lastSeenAt: string
  canLink: boolean
}
type SummaryRow = { platform: string; sport: string; status: string; count: number }
type Candidate = { id: string; name: string; position: string | null; team: string | null; currentId: string | null }

const PLATFORM_LABEL: Record<string, string> = {
  espn: 'ESPN', fantrax: 'Fantrax', fleaflicker: 'Fleaflicker', mfl: 'MFL', yahoo: 'Yahoo', sleeper: 'Sleeper', manual: 'AllFantasy',
}
const platformLabel = (p: string) => PLATFORM_LABEL[p] ?? p
const STATUS_TABS = [
  { id: 'open', label: 'To review' },
  { id: 'linked', label: 'Linked' },
  { id: 'ignored', label: 'Ignored' },
] as const

function daysAgo(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

export default function PlayerIdReviewClient() {
  const [status, setStatus] = useState<(typeof STATUS_TABS)[number]['id']>('open')
  const [group, setGroup] = useState<{ platform: string; sport: string } | null>(null)
  const [query, setQuery] = useState('')
  const [summary, setSummary] = useState<SummaryRow[]>([])
  const [items, setItems] = useState<Item[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    const params = new URLSearchParams({ status })
    if (group) {
      params.set('platform', group.platform)
      params.set('sport', group.sport)
    }
    if (query.trim()) params.set('q', query.trim())
    try {
      const res = await fetch(`/api/admin/player-id-review?${params}`, { cache: 'no-store' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.ok) throw new Error(body?.error || 'Could not load the queue.')
      setSummary(body.summary)
      setItems(body.items)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the queue.')
      setItems([])
    }
  }, [status, group, query])

  useEffect(() => {
    setItems(null)
    const t = setTimeout(() => void load(), query ? 300 : 0)
    return () => clearTimeout(t)
  }, [load, query])

  const groups = summary.filter((r) => r.status === status)
  const removeItem = (id: string, message: string) => {
    setItems((list) => list?.filter((i) => i.id !== id) ?? null)
    setOpenId(null)
    setNotice(message)
    void load()
  }

  return (
    <section className="mt-6">
      <div role="tablist" aria-label="Status" className="flex gap-2">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={status === tab.id}
            onClick={() => { setStatus(tab.id); setGroup(null); setOpenId(null); setNotice(null) }}
            className={`min-h-11 rounded-full px-4 text-sm font-bold ${status === tab.id ? 'bg-cyan-300 text-slate-950' : 'border border-white/15 text-white/80 hover:text-white'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2" aria-label="Platform and sport">
        <button
          onClick={() => setGroup(null)}
          aria-pressed={group === null}
          className={`min-h-11 rounded-xl px-3 text-sm font-bold ${group === null ? 'bg-white/15 text-white' : 'border border-white/10 text-white/70'}`}
        >
          All · {groups.reduce((n, g) => n + g.count, 0)}
        </button>
        {groups.map((g) => {
          const active = group?.platform === g.platform && group?.sport === g.sport
          return (
            <button
              key={`${g.platform}|${g.sport}`}
              onClick={() => setGroup({ platform: g.platform, sport: g.sport })}
              aria-pressed={active}
              className={`min-h-11 rounded-xl px-3 text-sm font-bold ${active ? 'bg-white/15 text-white' : 'border border-white/10 text-white/70'}`}
            >
              {platformLabel(g.platform)} {g.sport} · {g.count}
            </button>
          )
        })}
      </div>

      <label className="mt-4 block">
        <span className="sr-only">Search by name or ID</span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name or ID"
          className="min-h-11 w-full rounded-xl border border-white/15 bg-black/30 px-4 text-sm text-white placeholder:text-white/45"
        />
      </label>

      {notice && <p role="status" className="mt-4 rounded-xl bg-emerald-400/15 px-4 py-3 text-sm font-bold text-emerald-100">{notice}</p>}
      {error && (
        <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-rose-400/15 px-4 py-3 text-sm text-rose-100">
          <span>{error}</span>
          <button onClick={() => void load()} className="min-h-11 rounded-lg px-3 font-bold underline">Try again</button>
        </div>
      )}

      {items === null ? (
        <p className="mt-6 text-sm text-white/60" aria-live="polite">Loading…</p>
      ) : items.length === 0 && !error ? (
        <p className="mt-6 rounded-2xl border border-white/10 px-4 py-6 text-center text-sm text-white/70">
          {status === 'open' ? 'Nothing to review. Every rostered player is matched.' : 'Nothing here yet.'}
        </p>
      ) : (
        <ul className="mt-4 grid gap-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-2xl border border-white/10 bg-white/[0.04]">
              <button
                onClick={() => { setOpenId(openId === item.id ? null : item.id); setNotice(null) }}
                aria-expanded={openId === item.id}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span className="min-w-0">
                  <span className="block truncate font-bold text-white">{item.displayName || 'No name recorded'}</span>
                  <span className="block truncate text-xs text-white/60">
                    {platformLabel(item.platform)} {item.sport} · ID {item.providerPlayerId}
                    {item.kind === 'team_defense' ? ' · team defense' : ''}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs text-white/60">
                  <span className="block font-bold text-white/85">seen {item.seenCount}×</span>
                  {daysAgo(item.lastSeenAt)}
                </span>
              </button>
              {openId === item.id && (
                <ItemActions item={item} onDone={removeItem} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ItemActions({ item, onDone }: { item: Item; onDone: (id: string, message: string) => void }) {
  const [search, setSearch] = useState(item.displayName ?? '')
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!item.canLink || item.status !== 'open') return
    setCandidates(null)
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/player-id-review/${item.id}?q=${encodeURIComponent(search)}`, { cache: 'no-store' })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body?.ok) throw new Error(body?.error || 'Could not search players.')
        setCandidates(body.candidates)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not search players.')
        setCandidates([])
      }
    }, 300)
    return () => clearTimeout(t)
  }, [item.id, item.canLink, item.status, search])

  async function act(payload: Record<string, string>, message: string, key: string) {
    setBusy(key)
    setError(null)
    try {
      const res = await fetch(`/api/admin/player-id-review/${item.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.ok) throw new Error(body?.error || 'Could not save that change.')
      onDone(item.id, message)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that change.')
    } finally {
      setBusy(null)
    }
  }

  if (item.status !== 'open') {
    return item.status === 'ignored' ? (
      <div className="border-t border-white/10 px-4 py-3">
        <button
          onClick={() => void act({ action: 'reopen' }, 'Moved back to review.', 'reopen')}
          disabled={busy !== null}
          className="min-h-11 rounded-xl border border-white/20 px-4 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Move back to review'}
        </button>
        {error && <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p>}
      </div>
    ) : null
  }

  return (
    <div className="border-t border-white/10 px-4 py-3">
      {item.canLink ? (
        <>
          <label className="block">
            <span className="text-xs font-bold text-white/70">Find the player this ID belongs to</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Player name"
              className="mt-1 min-h-11 w-full rounded-xl border border-white/15 bg-black/30 px-4 text-sm text-white placeholder:text-white/45"
            />
          </label>
          {candidates === null ? (
            <p className="mt-3 text-sm text-white/60">Searching…</p>
          ) : candidates.length === 0 ? (
            <p className="mt-3 text-sm text-white/70">No {item.sport} player by that name. Try another spelling.</p>
          ) : (
            <ul className="mt-3 grid gap-2">
              {candidates.map((c) => {
                const taken = c.currentId !== null && c.currentId !== item.providerPlayerId
                return (
                  <li key={c.id} className="flex items-center justify-between gap-3 rounded-xl bg-black/25 px-3 py-2">
                    <span className="min-w-0 text-sm">
                      <span className="block truncate font-bold text-white">{c.name}</span>
                      <span className="block text-xs text-white/60">
                        {[c.position, c.team].filter(Boolean).join(' · ') || 'No position or team'}
                        {taken ? ` · already has ID ${c.currentId}` : ''}
                      </span>
                    </span>
                    <button
                      onClick={() => void act({ action: 'link', identityId: c.id }, `Linked to ${c.name}.`, c.id)}
                      disabled={busy !== null || taken}
                      className="min-h-11 shrink-0 rounded-xl bg-cyan-300 px-4 text-sm font-black text-slate-950 disabled:bg-white/15 disabled:text-white/50"
                    >
                      {busy === c.id ? 'Linking…' : 'Link'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      ) : (
        <p className="text-sm text-white/70">
          {item.kind === 'team_defense'
            ? 'A team defense that could not be read. It cannot be linked to a player.'
            : `${platformLabel(item.platform)} IDs are not stored on player records, so this one cannot be linked.`}
        </p>
      )}
      <button
        onClick={() => void act({ action: 'ignore' }, 'Ignored.', 'ignore')}
        disabled={busy !== null}
        className="mt-3 min-h-11 rounded-xl border border-white/20 px-4 text-sm font-bold text-white/85 disabled:opacity-50"
      >
        {busy === 'ignore' ? 'Saving…' : 'Ignore — not a real player'}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p>}
    </div>
  )
}
