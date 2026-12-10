'use client'
/* eslint-disable @next/next/no-img-element -- pre-sized webp art */
import { useCallback, useEffect, useState } from 'react'
import { itemNoticeCopy, type ItemNoticeKind } from '@/lib/zombie/itemNotices'
import { zombieItemArt } from '@/lib/zombie/zombie-visual-system'

type Notice = { id: string; kind: ItemNoticeKind; itemType: string; reason: string | null; otherTeamName: string | null; week: number }

/**
 * Celebratory pop-up for items won (weekly high score, score band, Bashing/Mauling, loot) and a
 * "lost item" notice for the loser. Shows each notice once: dismissing POSTs them seen.
 * Bottom sheet on mobile, centered dialog on desktop.
 */
export function ZombieItemAwardToast({ leagueId, initial }: { leagueId: string; initial?: Notice[] }) {
  const [notices, setNotices] = useState<Notice[]>(initial ?? [])
  const [index, setIndex] = useState(0)

  useEffect(() => {
    if (initial) return
    let active = true
    fetch(`/api/zombie/inventory?leagueId=${encodeURIComponent(leagueId)}&notices=1`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : { notices: [] }))
      .then((d: { notices?: Notice[] }) => { if (active) setNotices(d.notices ?? []) })
      .catch(() => {})
    return () => { active = false }
  }, [leagueId, initial])

  const dismiss = useCallback(() => {
    const ids = notices.map(n => n.id)
    setNotices([])
    if (ids.length) {
      void fetch('/api/zombie/inventory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leagueId, noticeIds: ids }) }).catch(() => {})
    }
  }, [leagueId, notices])

  useEffect(() => {
    if (!notices.length) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [notices.length, dismiss])

  if (!notices.length) return null
  const n = notices[Math.min(index, notices.length - 1)]!
  const copy = itemNoticeCopy(n)
  const lost = n.kind === 'lost'
  return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center" data-testid="zombie-item-award-toast">
    <div role="dialog" aria-modal="true" aria-labelledby="zombie-award-title"
      className={'w-full max-w-md rounded-t-3xl border p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white shadow-2xl sm:rounded-3xl ' +
        (lost ? 'border-orange-500/40 bg-gradient-to-b from-[#2a1410] to-[#120b0a]' : 'border-lime-300/40 bg-gradient-to-b from-[#1d1530] to-[#0d0b14]')}>
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden />
      <div className="flex flex-col items-center text-center">
        <div className={'relative mb-3 grid h-32 w-32 place-items-center rounded-full ' + (lost ? 'bg-orange-500/10' : 'bg-lime-400/10 shadow-[0_0_60px_rgba(163,230,53,0.35)]')}>
          <img src={zombieItemArt(n.itemType, 256)} width={112} height={112} alt="" aria-hidden className={'h-28 w-28 ' + (lost ? 'opacity-60 grayscale' : 'motion-safe:animate-bounce')} />
        </div>
        <p className={'text-[11px] font-bold uppercase tracking-[0.2em] ' + (lost ? 'text-orange-300' : 'text-lime-300')}>{lost ? 'Item lost' : n.kind === 'taken' ? 'Loot!' : 'Item earned'}</p>
        <h2 id="zombie-award-title" className="mt-1 text-2xl font-black">{copy.title}</h2>
        <p className="mt-1 text-sm text-white/70">{copy.detail}</p>
      </div>
      {notices.length > 1 && <div className="mt-4 flex items-center justify-center gap-2" aria-label={`Notice ${index + 1} of ${notices.length}`}>
        {notices.map((x, i) => <button key={x.id} type="button" aria-label={`Show notice ${i + 1}`} onClick={() => setIndex(i)}
          className={'h-2.5 rounded-full transition-all ' + (i === index ? 'w-6 bg-lime-300' : 'w-2.5 bg-white/25')} />)}
      </div>}
      <div className="mt-5 flex gap-2">
        {notices.length > 1 && index < notices.length - 1
          ? <button type="button" onClick={() => setIndex(index + 1)} className="min-h-[48px] flex-1 rounded-xl bg-lime-400 font-bold text-black">Next ({index + 2}/{notices.length})</button>
          : <button type="button" onClick={dismiss} className="min-h-[48px] flex-1 rounded-xl bg-lime-400 font-bold text-black">{lost ? 'Got it' : 'Nice!'}</button>}
        <a href={`/zombie/${encodeURIComponent(leagueId)}/items`} onClick={dismiss} className="grid min-h-[48px] flex-1 place-items-center rounded-xl border border-white/20 font-semibold">Open inventory</a>
      </div>
    </div>
  </div>
}

/** Small item icon chips attached to a team (My Team, standings, matchup card). */
export function ZombieItemChips({ items, max = 6, size = 'sm' }: { items: ReadonlyArray<{ itemType: string; isUsed?: boolean; isExpired?: boolean }>; max?: number; size?: 'sm' | 'md' }) {
  const held = items.filter(i => !i.isUsed && !i.isExpired)
  if (!held.length) return null
  const counts = new Map<string, number>()
  for (const i of held) counts.set(i.itemType, (counts.get(i.itemType) ?? 0) + 1)
  const px = size === 'md' ? 'h-6 w-6' : 'h-4 w-4'
  const entries = [...counts.entries()].slice(0, max)
  return <span className="inline-flex flex-wrap items-center gap-1" aria-label={entries.map(([t, c]) => `${c} ${t.replace('weapon_', '')}`).join(', ')} data-testid="zombie-item-chips">
    {entries.map(([t, c]) => <span key={t} className="inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-black/40 px-1 py-0.5 text-[11px] font-bold text-white/85">
      <img src={zombieItemArt(t, 64)} alt="" aria-hidden width={24} height={24} className={px} />{c > 1 ? c : null}
    </span>)}
  </span>
}
