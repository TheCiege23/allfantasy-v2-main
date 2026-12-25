'use client'

/**
 * My Team, Campus to Canton: the college players who reached the pros, each with the pro player he was matched to and
 * one Promote button. Nothing is shown when nobody is waiting.
 *
 * A manager never picks the player: the match is made by id every day (lib/devy/graduationSweep.ts). A commissioner can
 * correct it here by searching a name, and the correction is saved, so the manager sees it too.
 */

import { useCallback, useEffect, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { C2C_PROMOTION_COPY } from '@/lib/i18n/c2c-promotion-copy'

type Pro = { id: string; name: string; position: string | null; team: string | null }
export type C2CPromotionRow = {
  rightsId: string
  teamName: string | null
  mine: boolean
  college: { name: string; position: string; school: string } | null
  pro: Pro | null
  blocked: 'full' | 'limit' | null
}
export type C2CPromotionData = { sport: 'NBA' | 'NFL'; commissioner: boolean; eligible: C2CPromotionRow[] }

const describe = (p: Pro) => [p.name, p.position, p.team].filter(Boolean).join(' · ')
const SMALL_BUTTON = 'min-h-[44px] rounded-lg border border-[var(--line)] px-3 text-sm font-semibold text-[var(--text)] disabled:opacity-50'

export function C2CPromotionPanel({ leagueId, onPromoted }: { leagueId: string; onPromoted?: () => void }) {
  const m = useMessages(C2C_PROMOTION_COPY)
  const api = `/api/leagues/${encodeURIComponent(leagueId)}/merged-devy-c2c/promotion`
  const [data, setData] = useState<C2CPromotionData | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(api, { cache: 'no-store', signal })
      if (!res.ok) throw new Error()
      const json = (await res.json()) as C2CPromotionData
      if (signal?.aborted) return
      setData(json)
      setFailed(false)
    } catch {
      if (!signal?.aborted) setFailed(true)
    }
  }, [api])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const send = async (method: 'POST' | 'PATCH', body: object) => {
    const res = await fetch(api, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    const json = (await res?.json().catch(() => null)) as { code?: string } | null
    return { ok: Boolean(res?.ok), code: json?.code }
  }

  const promote = async (row: C2CPromotionRow) => {
    if (!row.pro || busy) return
    setBusy(row.rightsId)
    setNote(null)
    const { ok, code } = await send('POST', { rightsId: row.rightsId, promotedProPlayerId: row.pro.id })
    setNote({
      bad: !ok,
      text: ok ? m.promoted(row.pro.name) : code === 'full' ? m.full : code === 'limit' ? m.limit : code === 'not_matched' ? m.notMatched : m.notPromoted,
    })
    // Read again either way: one promotion can fill the last spot, and a refusal means this list was out of date.
    await load()
    setBusy(null)
    if (ok) onPromoted?.()
  }

  const match = async (row: C2CPromotionRow, pro: Pro) => {
    setBusy(row.rightsId)
    setNote(null)
    const { ok } = await send('PATCH', { rightsId: row.rightsId, proPlayerId: pro.id })
    setNote({ bad: !ok, text: ok ? m.matchSaved(pro.name) : m.matchNotSaved })
    if (ok) {
      setChoosing(null)
      await load()
    }
    setBusy(null)
  }

  if (!data) {
    return failed ? (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm text-[var(--text2)]" role="alert">
        {m.notLoaded}
        <button type="button" className={SMALL_BUTTON} onClick={() => void load()}>{m.retry}</button>
      </div>
    ) : null
  }
  if (!data.eligible.length && !note) return null

  const { sport, commissioner } = data
  const mine = data.eligible.filter((r) => r.mine)
  const others = data.eligible.filter((r) => !r.mine)

  const renderRow = (row: C2CPromotionRow) => {
    const name = row.college?.name ?? row.pro?.name ?? m.collegePlayer
    return (
      <li key={row.rightsId} className="border-t border-[var(--line)] px-3 py-3 first:border-t-0">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-[180px]">
            <p className="break-words text-[15px] font-semibold text-[var(--text)]">{name}</p>
            <p className="break-words text-xs text-[var(--muted)]">
              {[row.college?.position, row.college?.school, row.mine ? null : row.teamName].filter(Boolean).join(' · ')}
            </p>
            <p className="mt-1 break-words text-sm text-[var(--text2)]">{row.pro ? m.matched(sport, describe(row.pro)) : m.unmatched(sport)}</p>
            {row.blocked ? <p className="mt-1 text-sm text-[var(--warn)]">{row.blocked === 'full' ? m.full : m.limit}</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {commissioner ? (
              <button type="button" disabled={Boolean(busy)} aria-expanded={choosing === row.rightsId} className={SMALL_BUTTON}
                onClick={() => setChoosing(choosing === row.rightsId ? null : row.rightsId)}>
                {choosing === row.rightsId ? m.cancel : row.pro ? m.change : m.choose}
              </button>
            ) : null}
            {row.pro && !row.blocked ? (
              <button type="button" disabled={Boolean(busy)} aria-label={m.promoteName(name)}
                className="min-h-[44px] rounded-lg bg-[var(--good)] px-5 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
                onClick={() => void promote(row)}>
                {busy === row.rightsId && choosing !== row.rightsId ? m.promoting : m.promote}
              </button>
            ) : null}
          </div>
        </div>
        {choosing === row.rightsId ? <MatchPicker api={api} label={m.chooseFor(name, sport)} disabled={Boolean(busy)} onPick={(pro) => void match(row, pro)} /> : null}
      </li>
    )
  }

  const LIST = 'rounded-lg border border-[var(--line)] bg-[var(--surface2)]'
  return (
    <section className="mb-3 space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 sm:p-4" data-testid="c2c-promotion-panel" aria-labelledby="c2c-promotion-title">
      <div>
        <h3 id="c2c-promotion-title" className="text-[15px] font-bold text-[var(--text)]">{m.title}</h3>
        {data.eligible.length ? <p className="mt-0.5 text-sm text-[var(--text2)]">{m.intro(sport)}</p> : null}
      </div>
      <p role="status" aria-live="polite" className={note ? `text-sm ${note.bad ? 'text-[var(--bad)]' : 'text-[var(--good)]'}` : 'sr-only'}>{note?.text ?? ''}</p>
      {mine.length ? <ul className={LIST}>{mine.map(renderRow)}</ul> : null}
      {others.length ? (
        <>
          <p className="text-xs font-semibold text-[var(--muted)]">{m.otherTeams}</p>
          <ul className={LIST}>{others.map(renderRow)}</ul>
        </>
      ) : null}
    </section>
  )
}

/** A commissioner types a name and taps the player. */
function MatchPicker({ api, label, disabled, onPick }: { api: string; label: string; disabled: boolean; onPick: (pro: Pro) => void }) {
  const m = useMessages(C2C_PROMOTION_COPY)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Pro[] | null>(null)
  const [failed, setFailed] = useState(false)
  const q = query.trim()

  useEffect(() => {
    setFound(null)
    setFailed(false)
    if (q.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${api}?search=${encodeURIComponent(q)}`, { cache: 'no-store', signal: controller.signal })
        if (!res.ok) throw new Error()
        const json = (await res.json()) as { players: Pro[] }
        if (!controller.signal.aborted) setFound(json.players)
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [api, q])

  return (
    <div className="mt-3">
      <label className="block text-sm font-semibold text-[var(--text)]">
        {label}
        {/* 16px, so a phone does not zoom in when the box is tapped. */}
        <input type="search" autoFocus autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)}
          className="mt-1 block min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-base font-normal text-[var(--text)]" />
      </label>
      <p role="status" className="mt-1 text-xs text-[var(--muted)]">
        {q.length < 2 ? m.typeName : failed ? m.searchFailed : !found ? m.searching : found.length ? '' : m.noneFound}
      </p>
      {found?.length ? (
        <ul className="mt-1 max-h-[264px] overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--surface)]">
          {found.map((pro) => (
            <li key={pro.id} className="border-t border-[var(--line)] first:border-t-0">
              <button type="button" disabled={disabled} onClick={() => onPick(pro)} className="min-h-[44px] w-full break-words px-3 py-2 text-left text-sm text-[var(--text)] disabled:opacity-50">
                {describe(pro)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
