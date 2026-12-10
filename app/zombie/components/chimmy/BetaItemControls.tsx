'use client'
import { type ReactNode, useState } from 'react'
import { useZombieDmCommand } from './useZombieDmCommand'
import { betaItemBonus, readyItem, WEAPON_POINTS, WEAPON_SCORE_BANDS, type BetaItem, type ItemBonus } from '@/lib/zombie/beta2025Items'
import { zombieItemArt, zombieItemKindClasses, type ZombieItemKind } from '@/lib/zombie/zombie-visual-system'

type Inventory = {
  appliedItemBonus?: ItemBonus | null; items: Array<BetaItem & { itemLabel: string }>; teamStatus: string; week: number
  experienceMode: string | null; isCommissionerView?: boolean; weekBecameZombie?: number | null
  /** Sport context from /api/zombie/inventory (all 7 sports). */
  sport?: string; periodLabel?: string; weaponScale?: number
}

const ITEM_ART: Record<string, { src: string; name: string; kind: ZombieItemKind }> = {
  serum: { src: zombieItemArt('serum', 128), name: 'Serum', kind: 'serum' },
  weapon_knife: { src: zombieItemArt('weapon_knife', 128), name: 'Knife', kind: 'weapon' },
  weapon_axe: { src: zombieItemArt('weapon_axe', 128), name: 'Axe', kind: 'weapon' },
  weapon_bow: { src: zombieItemArt('weapon_bow', 128), name: 'Bow', kind: 'weapon' },
  weapon_gun: { src: zombieItemArt('weapon_gun', 128), name: 'Gun', kind: 'weapon' },
  weapon_bomb: { src: zombieItemArt('weapon_bomb', 128), name: 'Bomb', kind: 'bomb' },
}
const fmt = (n: number) => Number.isInteger(n) ? String(n) : n.toFixed(n < 10 ? 2 : 1).replace(/\.?0+$/, '')

/** Weapon earn lines in the league's sport scale (NFL 100 … 120). */
export function weaponBandText(scale = 1): string {
  return [...WEAPON_SCORE_BANDS].reverse().map(b => `${ITEM_ART[b.itemType]!.name} ${fmt(b.min * scale)}+`).join(' · ')
}

function Row({ type, title, effect, status, children }: { type: string; title: string; effect: string; status?: string; children?: ReactNode }) {
  const art = ITEM_ART[type] ?? ITEM_ART.serum!
  const tone = zombieItemKindClasses(art.kind)
  return <li className={`grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-xl border p-3 ring-1 sm:flex sm:gap-3 ${tone.bg} ${tone.ring}`}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={art.src} alt="" aria-hidden width={40} height={40} className="h-10 w-10 shrink-0" />
    <div className="min-w-0 flex-1">
      <p className={`truncate font-semibold ${tone.text}`}>{title}</p>
      <p className="text-xs text-white/65"><strong className="text-white">{effect}</strong>{status ? ` · ${status}` : ''}</p>
    </div>
    {children && <div className="col-start-2 min-w-0 sm:shrink-0">{children}</div>}
  </li>
}

export function BetaItemControls({ leagueId, data, onChange }: { leagueId: string; data: Inventory; onChange?: () => void }) {
  const [count, setCount] = useState(1)
  const [confirmBomb, setConfirmBomb] = useState(false)
  const { isSending, feedback, sendCommand } = useZombieDmCommand(leagueId)
  const period = data.periodLabel ?? 'Week'
  const serums = data.items.filter(i => readyItem(i, data.week) && i.itemType.includes('serum'))
  const bomb = data.items.find(i => readyItem(i, data.week) && i.itemType === 'weapon_bomb')
  const weapons = data.items.filter(i => !i.isUsed && !i.isExpired && WEAPON_POINTS[i.itemType] && i.itemType !== 'weapon_bomb')
  let bonus: ItemBonus
  try { bonus = data.appliedItemBonus ?? betaItemBonus('self', data.teamStatus, data.items, data.week, data.experienceMode !== 'simple') }
  catch { return <p role="alert" className="rounded-xl border border-amber-400/30 p-4 text-sm text-amber-100">Your roster needs commissioner review before items can be used.</p> }
  const zombie = bonus.role === 'Zombie'
  const weaponsOn = data.experienceMode !== 'simple'
  const canAct = !data.isCommissionerView && !isSending && !zombie
  const run = async (message: string) => { if (await sendCommand(message)) { setConfirmBomb(false); setCount(1); onChange?.() } }
  const safeCount = Math.min(Math.max(1, count), Math.max(1, serums.length))
  const empty = !serums.length && !bomb && (!weaponsOn || !weapons.length)

  return <section className="space-y-4" data-testid="beta-item-controls" aria-label={`Items for ${period} ${data.week}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-white/70">{period} {data.week}</p>
      <p className="rounded-full border border-teal-300/30 bg-teal-500/10 px-3 py-1 text-sm font-bold text-teal-100" aria-label={`Item bonus plus ${bonus.bonus} points`}>
        Bonus +{bonus.bonus}
      </p>
    </div>
    {zombie && <p role="note" className="rounded-xl border border-lime-400/30 bg-lime-500/10 p-3 text-sm text-lime-100">
      Zombies can’t use items. 2 serums revive you at {period.toLowerCase()} end{data.weekBecameZombie === data.week ? ' (not this one)' : ''}.
    </p>}
    {empty ? <p role="status" className="rounded-xl border border-white/10 bg-black/25 p-4 text-sm text-white/70">No items yet.</p> :
      <ul className="space-y-2">
        {serums.length > 0 && <Row type="serum" title={`Serum × ${serums.length}`} effect="+10 pts vs Zombie" status="before last starter">
          {!zombie && <div className="flex items-center gap-1">
            <button type="button" aria-label="Fewer serums" disabled={!canAct || safeCount <= 1} onClick={() => setCount(safeCount - 1)} className="min-h-11 min-w-11 rounded-lg border border-white/15 text-lg disabled:opacity-40">−</button>
            <output aria-label="Serums to use" aria-live="polite" className="w-8 text-center font-bold">{safeCount}</output>
            <button type="button" aria-label="More serums" disabled={!canAct || safeCount >= serums.length} onClick={() => setCount(safeCount + 1)} className="min-h-11 min-w-11 rounded-lg border border-white/15 text-lg disabled:opacity-40">+</button>
            <button type="button" disabled={!canAct} onClick={() => void run(`@Chimmy use ${safeCount} serums`)} className="min-h-11 rounded-lg bg-teal-500/30 px-4 font-semibold text-teal-50 hover:bg-teal-500/40 disabled:opacity-40">
              Use +{safeCount * 10}
            </button>
          </div>}
        </Row>}
        {weaponsOn && bomb && <Row type="weapon_bomb" title="Bomb" effect="+35 pts once" status="replaces weapons">
          {!zombie && !bonus.bombId && (confirmBomb
            ? <div className="flex gap-1">
              <button type="button" disabled={!canAct} onClick={() => void run('@Chimmy use bomb')} className="min-h-11 rounded-lg bg-red-600/70 px-4 font-semibold text-white disabled:opacity-40">Confirm</button>
              <button type="button" onClick={() => setConfirmBomb(false)} className="min-h-11 rounded-lg border border-white/15 px-3">Cancel</button>
            </div>
            : <button type="button" disabled={!canAct} onClick={() => setConfirmBomb(true)} className="min-h-11 rounded-lg border border-red-400/40 bg-red-600/25 px-4 font-semibold text-red-100 disabled:opacity-40">Use</button>)}
          {bonus.bombId && <span className="text-xs font-semibold text-red-100">Used</span>}
        </Row>}
        {weaponsOn && weapons.map(i => <Row key={i.id} type={i.itemType} title={ITEM_ART[i.itemType]?.name ?? i.itemLabel} effect={`+${WEAPON_POINTS[i.itemType]} pts`}
          status={i.activatesAtWeek && i.activatesAtWeek > data.week ? `${period} ${i.activatesAtWeek}` : bonus.weaponIds.includes(i.id) ? 'Equipped' : zombie ? 'Held' : 'Held · top 2 count'} />)}
      </ul>}
    {weaponsOn && <p className="text-xs text-white/50">Earn weapons: {weaponBandText(data.weaponScale)}</p>}
    {data.isCommissionerView && <p className="text-xs text-white/50">Commissioner view: read only.</p>}
    {isSending && <p role="status" className="text-sm text-white/70">Applying…</p>}
    {feedback && <p role={feedback.kind === 'success' ? 'status' : 'alert'} className={feedback.kind === 'success' ? 'text-sm text-emerald-200' : 'text-sm text-red-200'}>{feedback.text}</p>}
  </section>
}
