'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AmbushSchedulePicker, type AmbushPreview } from './AmbushSchedulePicker'
import type { AmbushSlotPair } from '@/lib/zombie/ambushSchedule'

type Workflow = { id: string; kind: string; status: string; week: number | null; deadlineAt: string | null; canRespond: boolean; choices: string[]; offerIndex?: number }
type Pack = { supported: boolean; owner?: boolean; canStartDraw?: boolean; canAmbush?: boolean; correctionHoldFromWeek?: number | null; nominees?: Array<{ id: string; name: string; veteran?: boolean }>; veteranSource?: 'owner_review' | 'history' | null; veteransFirst?: boolean; offerAmbushes?: number; workflows: Workflow[] }
type Preview = AmbushPreview
const labels: Record<string, string> = { accept: 'Accept role', decline: 'Decline', spare: 'Spare', infect: 'Turn into Zombie', replace: 'Become Whisperer', become_whisperer: 'Become Whisperer' }
const titles: Record<string, string> = { initial_offer: 'Whisperer offer', second_offer: 'Second Whisperer seat', survivor_bash: 'You bashed a Survivor', whisperer_bash: 'You bashed the Whisperer', whisperer_maul: 'Whisperer succession after revival' }
/** "two seasonal ambushes", from the league's own count (the 2025 NFL rules fix two; other sports set it). */
function ambushText(count = 2) {
  const words = ['no', 'one', 'two', 'three', 'four', 'five']
  return `${words[count] ?? count} seasonal ambush${count === 1 ? '' : 'es'}`
}
const control = 'min-h-11 rounded-xl border border-emerald-400/30 bg-[#081b18] px-3 py-2 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50'

/**
 * `ambushOnly`: just the Whisperer's Ambush card and its picker, for the chat hub's action cards, where
 * combat decisions already have their own cards. It shows nothing unless an ambush can be used now.
 */
export function ZombieRoleActions({ leagueId, onChanged, ambushOnly = false }: { leagueId: string; onChanged?: () => void; ambushOnly?: boolean }) {
  const [pack, setPack] = useState<Pack | null>(null)
  const [message, setMessage] = useState('')
  /** A failed first load: said plainly, never the route's raw error text (2026-11-23). */
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [ambushError, setAmbushError] = useState('')
  const [nominee, setNominee] = useState('')
  const [reason, setReason] = useState('')
  const [veterans, setVeterans] = useState<string[] | null>(null)
  const requestId = useRef<string | null>(null)
  const lastPlan = useRef<string | null>(null)
  const generation = useRef(0)
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/zombie/role-workflows?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include', signal })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Could not load role decisions.')
    if (typeof result.supported !== 'boolean' || !Array.isArray(result.workflows)) throw new Error('Role decisions returned an incomplete response. Refresh to retry.')
    if (!signal?.aborted) { setPack(result); setLoadFailed(false) }
  }, [leagueId])
  useEffect(() => {
    const controller = new AbortController()
    generation.current += 1
    setPack(null); setPreview(null); setAmbushError(''); setMessage(''); setLoadFailed(false); requestId.current = null
    void load(controller.signal).catch(() => { if (!controller.signal.aborted) setLoadFailed(true) })
    const timer = setInterval(() => { void load(controller.signal).catch(() => {}) }, 30_000)
    setNominee(''); setReason(''); setVeterans(null); setBusy(false)
    return () => { generation.current += 1; controller.abort(); clearInterval(timer) }
  }, [load])
  async function post(body: Record<string, unknown>) {
    if (busy) return
    setBusy(true); setMessage('')
    const version = generation.current
    try {
      const response = await fetch('/api/zombie/role-workflows', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leagueId, ...body }) })
      const result = await response.json()
      if (version !== generation.current) return
      if (!response.ok) throw new Error(result.error || 'Decision could not be saved.')
      setMessage('Saved. Your league status is up to date.'); setVeterans(null); await load(); onChanged?.()
    } catch (error) { if (version === generation.current) setMessage(error instanceof Error ? error.message : 'Could not save. Refresh and try again.') }
    finally { if (version === generation.current) setBusy(false) }
  }
  async function openAmbush() {
    setBusy(true); setMessage('')
    const version = generation.current
    try {
      const response = await fetch(`/api/zombie/ambush?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      const result = await response.json()
      if (version !== generation.current) return
      if (!response.ok) throw new Error(result.error || 'Could not preview matchups.')
      if (!result || !Array.isArray(result.matches)) throw new Error('The matchup preview was incomplete. Try again.')
      setPreview(result); setAmbushError(''); requestId.current = null
    } catch (error) { if (version === generation.current) setMessage(error instanceof Error ? error.message : 'Could not preview matchups.') }
    finally { if (version === generation.current) setBusy(false) }
  }
  async function confirmAmbush(pairs: AmbushSlotPair[]) {
    if (!preview || busy) return
    // Same plan → same request ID, so a retry after a dropped connection never spends a second ambush.
    const planKey = JSON.stringify(pairs)
    if (lastPlan.current !== planKey) { requestId.current = null; lastPlan.current = planKey }
    requestId.current ??= crypto.randomUUID()
    setBusy(true); setMessage(''); setAmbushError('')
    const version = generation.current
    try {
      const response = await fetch('/api/zombie/ambush', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, week: preview.week, previewHash: preview.previewHash, requestId: requestId.current,
          pairs }) })
      const result = await response.json()
      if (version !== generation.current) return
      if (!response.ok) throw new Error(result.error || 'Ambush could not be confirmed.')
      setMessage(result.scoreRefreshPending ? '🧟 Ambush posted to league chat. Score refresh is pending; the ambush was spent only once.' : '🧟 Ambush posted to league chat. Matchups updated.')
      setPreview(null); requestId.current = null; lastPlan.current = null; await load(); onChanged?.()
    } catch (error) { if (version === generation.current) setAmbushError(error instanceof Error ? error.message : 'Connection interrupted. Retry this same plan to check its saved result.') }
    finally { if (version === generation.current) setBusy(false) }
  }
  if (pack && !pack.supported) return null
  const ambushRow = <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-400/30 bg-rose-950/30 p-3">
    <p className="flex-1 text-sm text-white/70">🧟 Rewrite this week’s matchups. Kickoff locks apply for your sport.</p>
    <button className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white shadow-[0_0_18px_rgba(244,63,94,0.35)] hover:bg-rose-500 disabled:opacity-50" aria-haspopup="dialog" aria-busy={busy && !preview} disabled={busy} onClick={() => void openAmbush()}>{busy && !preview ? 'Loading…' : 'Ambush'}</button>
  </div>
  const picker = preview && <AmbushSchedulePicker key={preview.previewHash} preview={preview} busy={busy} serverError={ambushError}
    onFinalize={pairs => void confirmAmbush(pairs)} onClose={() => { setPreview(null); setAmbushError(''); requestId.current = null; lastPlan.current = null }} />
  if (ambushOnly) {
    if (!pack?.canAmbush && !message && !preview) return null
    return <section aria-label="Whisperer ambush" className="space-y-2" data-testid="zombie-chat-ambush">
      {message && !preview && <p role="status" aria-live="polite" className="text-sm text-emerald-100">{message}</p>}
      {pack?.canAmbush && ambushRow}
      {picker}
    </section>
  }
  if (!pack && !message && !loadFailed) return null
  // Nothing to decide this week: no card at all, rather than a header over an empty box.
  if (pack && !message && !pack.workflows.length && !pack.canStartDraw && !pack.canAmbush && pack.correctionHoldFromWeek == null) return null
  return <section aria-label="Your Zombie decisions" className="space-y-4 rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-emerald-950/70 to-[#090c18] p-4 text-white sm:p-5">
    <header><h2 className="font-black">Your decisions</h2><p className="mt-1 text-sm text-white/65">Choices only you can make this week.</p></header>
    {loadFailed && !pack && <p role="status" className="text-sm text-white/75">Your decisions didn’t load. Try again in a moment.</p>}
    {message && !preview && <p role="status" aria-live="polite" className="text-sm text-emerald-100">{message}</p>}
    {pack?.correctionHoldFromWeek != null && <p role="alert" className="text-sm text-amber-200">A stat correction from Week {pack.correctionHoldFromWeek} is awaiting commissioner recovery. Combat decisions and ambushes are held.</p>}
    {pack?.canStartDraw && <div className="space-y-3"><p className="text-sm text-white/70">Fill all seats, then run a random draw, separate from the draft order. Managers get 24-hour offers one at a time{pack.veteransFirst === false ? ', in that order.' : ': veterans first, then everyone else.'}</p>
      {pack.veteransFirst !== false && <details className="rounded-xl border border-white/10 p-3"><summary className="min-h-11 cursor-pointer text-sm">Review returning-manager eligibility</summary><p className="mb-2 text-sm text-white/65">A veteran completed at least one full prior season of this league or universe. {pack.veteranSource === 'history' ? 'These are marked from past seasons here; change them if someone played a past season off AllFantasy.' : 'You saved this review.'} Eligibility is sealed once offers begin.</p>
        {pack.nominees?.map(n => <label key={n.id} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" disabled={busy} checked={(veterans ?? pack.nominees?.filter(m => m.veteran).map(m => m.id) ?? []).includes(n.id)} onChange={e => { const selected = veterans ?? pack.nominees?.filter(m => m.veteran).map(m => m.id) ?? []; setVeterans(e.target.checked ? [...selected, n.id] : selected.filter(id => id !== n.id)) }} />{n.name}</label>)}
        <label className="block text-sm">Historical review reason<input className={`${control} mt-1 w-full`} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className={`${control} mt-2`} disabled={busy || veterans === null || reason.trim().length < 8} onClick={() => void post({ action: 'eligibility', veteranUserIds: veterans, reason })}>Save eligibility review</button>
      </details>}<button className={control} disabled={busy || veterans !== null} onClick={() => void post({ action: 'start' })}>Start Whisperer offers</button></div>}
    {pack?.workflows.map(row => <article key={row.id} className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
      <h3 className="font-semibold">{titles[row.kind] || 'Role decision'}{row.week ? ` · Week ${row.week}` : ''}</h3>
      {row.deadlineAt && <p className="text-sm text-white/70">Deadline: {new Date(row.deadlineAt).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} Eastern</p>}
      <p className="text-sm text-white/65">{row.kind === 'initial_offer' ? `Accepting grants ${ambushText(pack.offerAmbushes)}. Declining or timing out moves to the next eligible manager.` :
        row.kind === 'second_offer' ? `This league plays with two Whisperers. Accepting grants ${ambushText(pack.offerAmbushes)} of your own. Declining or timing out moves to the next manager.` : row.kind === 'whisperer_maul' ? 'Your two serums were already spent to revive. Accept the Whisperer role with its remaining ambushes, or decline and stay a Survivor. No response leaves the role vacant.' : row.kind === 'whisperer_bash' ? 'Spare the current Whisperer or turn them into a Zombie and inherit their remaining ambushes. No response means spare.' : 'Spare your opponent or turn them into a Zombie. No response means spare.'}</p>
      {row.canRespond ? <div className="flex flex-wrap gap-2">{row.choices.map(choice => <button key={choice} className={control} disabled={busy || Boolean(row.deadlineAt && Date.parse(row.deadlineAt) <= Date.now())}
        onClick={() => void post({ workflowId: row.id, decision: choice, offerIndex: row.offerIndex })}>{labels[choice] || choice}</button>)}</div> : <p className="text-sm text-white/55">{row.status === 'review_required' ? 'Commissioner review required: every manager declined or let the offer expire.' : 'Waiting for the eligible manager’s response.'}</p>}
      {pack.owner && row.kind === 'initial_offer' && row.status === 'review_required' && <div className="space-y-2">
        <label className="block text-sm">Nominate a manager<select className={`${control} mt-1 w-full`} value={nominee} onChange={e => setNominee(e.target.value)}><option value="">Choose a manager</option>{pack.nominees?.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
        <label className="block text-sm">Review reason<input className={`${control} mt-1 w-full`} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className={control} disabled={busy || !nominee || reason.trim().length < 8} onClick={() => void post({ action: 'nominate', nomineeId: nominee, reason })}>Send reviewed offer</button>
      </div>}
    </article>)}
    {pack?.canAmbush && ambushRow}
    {picker}
    <button className="min-h-11 text-sm text-emerald-200 underline" disabled={busy} onClick={() => { void load().then(() => setLoadFailed(false)).catch(() => setLoadFailed(true)) }}>Refresh</button>
  </section>
}
