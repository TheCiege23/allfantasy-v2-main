'use client'

/**
 * Open a SUPPLEMENTAL draft (owner's decisions 2026-11-30): an extra draft at any time, from players nobody
 * holds — rookies and prospects by default — run in the dispersal draft's room. Creating it leaves it ready
 * to start; the commissioner starts it from the room.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'

type Preview = { count: number; expansionTeams?: number; sample: Array<{ name?: string; position?: string; team: string | null }> }

/** An expansion draft (`?kind=expansion`) may run up to 30 rounds to fill a new roster; a supplemental draft 10. */
const EXPANSION_MAX_ROUNDS = 30

const LABEL = 'mb-1 block text-xs font-semibold text-white/60'
const INPUT = 'w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2 text-[13px] text-white'

export default function SupplementalDraftSetupPage() {
  const params = useParams<{ leagueId: string }>() ?? ({} as { leagueId: string })
  const leagueId = params.leagueId
  const router = useRouter()
  // The expansion draft (lib/redraft/offseason/dynastyExpansion.ts): only this offseason's new teams, every free
  // agent but this year's rookies, free.
  const expansion = useSearchParams()?.get('kind') === 'expansion'
  const [rounds, setRounds] = useState(expansion ? 15 : 2)
  const [orderMode, setOrderMode] = useState<'worst_first' | 'randomized'>(expansion ? 'randomized' : 'worst_first')
  const [pickTimeSeconds, setPickTimeSeconds] = useState(120)
  const [positions, setPositions] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    const params = new URLSearchParams()
    if (positions.trim()) params.set('positions', positions.trim())
    if (expansion) params.set('kind', 'expansion')
    const q = params.toString() ? `?${params.toString()}` : ''
    void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/supplemental-draft${q}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as Preview & { error?: string }
        if (!live) return
        if (!res.ok) {
          setError(json.error ?? 'Could not load the player pool.')
          setPreview(null)
          return
        }
        setError(null)
        setPreview(json)
      })
      .catch(() => live && setError('Could not load the player pool.'))
    return () => {
      live = false
    }
  }, [leagueId, positions, expansion])

  const noun = expansion ? 'expansion draft' : 'supplemental draft'
  const create = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/supplemental-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(expansion ? { kind: 'expansion' } : {}), rounds, orderMode, pickTimeSeconds, positions: positions.trim() || undefined }),
      })
      const json = (await res.json().catch(() => ({}))) as { draftId?: string; error?: string }
      if (!res.ok || !json.draftId) throw new Error(json.error ?? `Could not create the ${noun}`)
      toast.success(`${expansion ? 'Expansion' : 'Supplemental'} draft created. Start it when everyone is ready.`)
      router.push(`/league/${encodeURIComponent(leagueId)}/dispersal-draft/${encodeURIComponent(json.draftId)}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `Could not create the ${noun}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-6 text-white" data-testid="supplemental-setup">
      <div>
        <Link href={`/league/${encodeURIComponent(leagueId)}`} className="text-xs text-white/50 hover:text-white/80">← Back to league</Link>
        <h1 className="mt-2 text-xl font-bold">{expansion ? 'Expansion draft' : 'Supplemental draft'}</h1>
        {expansion ? (
          <p className="mt-1 text-sm text-white/60">
            The teams added this offseason build their rosters from players nobody holds. This year&apos;s rookies stay
            for the rookie draft, where the new teams pick first. Each pick joins the team at once.
          </p>
        ) : (
          <p className="mt-1 text-sm text-white/60">
            An extra draft from players nobody holds, at any time. By default the board is rookies and prospects only.
            Each pick joins the team at once; a full roster chooses a player to drop with its pick.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={LABEL}>Rounds</span>
          <select className={INPUT} value={rounds} onChange={(e) => setRounds(Number(e.target.value))} data-testid="supplemental-rounds">
            {Array.from({ length: expansion ? EXPANSION_MAX_ROUNDS : 10 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n} className="bg-[#0d1117]">{n}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>Order</span>
          <select className={INPUT} value={orderMode} onChange={(e) => setOrderMode(e.target.value as typeof orderMode)} data-testid="supplemental-order">
            {expansion ? null : <option value="worst_first" className="bg-[#0d1117]">Worst record first (recommended)</option>}
            <option value="randomized" className="bg-[#0d1117]">Random{expansion ? ' (the new teams have no record yet)' : ''}</option>
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>Pick clock</span>
          <select className={INPUT} value={pickTimeSeconds} onChange={(e) => setPickTimeSeconds(Number(e.target.value))}>
            {[0, 60, 120, 300, 600].map((s) => (
              <option key={s} value={s} className="bg-[#0d1117]">{s === 0 ? 'No clock' : s < 120 ? `${s} seconds` : `${s / 60} minutes`}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>Positions (optional)</span>
          <input className={INPUT} value={positions} placeholder="e.g. WR,RB" onChange={(e) => setPositions(e.target.value)} data-testid="supplemental-positions" />
        </label>
      </div>

      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm" data-testid="supplemental-preview">
        {error ? (
          <p className="text-red-300">{error}</p>
        ) : preview == null ? (
          <p className="text-white/50">Loading the player pool…</p>
        ) : preview.count === 0 ? (
          <p className="text-white/60">No eligible players right now.</p>
        ) : (
          <>
            <p className="font-semibold">
              {preview.count} players on the board
              {expansion && preview.expansionTeams != null ? ` · ${preview.expansionTeams} new team${preview.expansionTeams === 1 ? '' : 's'}` : ''}
            </p>
            <p className="mt-1 text-xs text-white/50">
              {preview.sample.map((p) => [p.name, p.position].filter(Boolean).join(' · ')).join(', ')}
              {preview.count > preview.sample.length ? ', …' : ''}
            </p>
          </>
        )}
      </section>

      <button
        type="button"
        disabled={busy || !preview || preview.count === 0}
        onClick={() => void create()}
        className="w-full rounded-lg bg-cyan-500/80 px-4 py-2.5 text-sm font-bold text-black disabled:opacity-50"
        data-testid="supplemental-create"
      >
        {expansion ? 'Create expansion draft' : 'Create supplemental draft'}
      </button>
    </main>
  )
}
