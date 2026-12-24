'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import {
  KOTH_CROWN_BONUS_MAX,
  KOTH_CROWN_BONUS_MIN,
  KOTH_CROWN_MODES,
  KOTH_DROP_COUNT_MAX,
  KOTH_DROP_COUNT_MIN,
  isKothCrownBonus,
  kingOfTheHillRuleLines,
  kothBaseText,
  kothCrownModeText,
  type KingOfTheHillRules,
} from '@/lib/king-of-the-hill/rules'
import type { KothBestBallSwitch } from '@/lib/king-of-the-hill/bestBall'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { useSaveScopeParticipant } from './SettingsSaveScope'

/**
 * The King of the Hill rules a commissioner can change after the league is made: how the King keeps the crown,
 * his weekly bonus, how many players a dethroned King loses, and the two playoff switches.
 *
 * Under the controls is the whole season in plain words, rewritten as the controls move
 * (`kingOfTheHillRuleLines`), so the commissioner reads what the league will play before saving it.
 * Redraft or Keeper is shown, not edited: it is chosen when the league is created. Best ball lineups can be
 * switched until the draft starts; after that the switch shows what the league plays, and why it is locked.
 */
export function KingOfTheHillRulesEditor({ leagueId, onSaved }: { leagueId: string; onSaved?: (rules: KingOfTheHillRules) => void }) {
  const { language, t } = useOptionalLanguage()
  const T = (text: string) => hubText(language, text)
  const [rules, setRules] = useState<KingOfTheHillRules | null>(null)
  const [bonusText, setBonusText] = useState('')
  const [bonusHint, setBonusHint] = useState('')
  const [baseline, setBaseline] = useState('')
  const [bestBallSwitch, setBestBallSwitch] = useState<KothBestBallSwitch>('not_offered')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setRules(null)
    setBaseline('')
    setError('')
    setSaved(false)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/king-of-the-hill`, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Could not load the King of the Hill rules')
        if (!body.rules) throw new Error('The King of the Hill rules are unavailable')
        const loaded = body.rules as KingOfTheHillRules
        setRules(loaded)
        setBonusText(String(loaded.crownBonus))
        setBonusHint(typeof body.bonusHint === 'string' ? body.bonusHint : '')
        setBestBallSwitch(body.bestBallSwitch === 'open' || body.bestBallSwitch === 'locked' ? body.bestBallSwitch : 'not_offered')
        setBaseline(JSON.stringify(loaded))
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load the King of the Hill rules')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [leagueId])

  const bonusValue = bonusText.trim() === '' ? NaN : Number(bonusText)
  const bonusValid = isKothCrownBonus(bonusValue)
  const draft: KingOfTheHillRules | null = rules ? { ...rules, crownBonus: bonusValid ? bonusValue : rules.crownBonus } : null
  const dirty = Boolean(draft && baseline && (JSON.stringify(draft) !== baseline || !bonusValid))
  const valid = Boolean(draft && bonusValid)
  const savedBestBall = baseline ? (JSON.parse(baseline) as KingOfTheHillRules).bestBall === true : false

  async function save(): Promise<boolean> {
    if (!draft || !valid || saving) return false
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/king-of-the-hill`, {
        method: 'PATCH', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          crownMode: draft.crownMode, crownBonus: draft.crownBonus, dropCount: draft.dropCount,
          playoffDrops: draft.playoffDrops, playoffBonus: draft.playoffBonus,
          // Sent only when it moved, so a page left open past the draft can still save the other rules.
          ...(draft.bestBall !== savedBestBall ? { bestBall: draft.bestBall } : {}),
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not save the King of the Hill rules')
      if (!body.rules) throw new Error('The server did not confirm your rules. Try saving again.')
      const stored = body.rules as KingOfTheHillRules
      setRules(stored)
      setBonusText(String(stored.crownBonus))
      setBaseline(JSON.stringify(stored))
      onSaved?.(stored)
      setSaved(true)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the King of the Hill rules')
      return false
    } finally {
      setSaving(false)
    }
  }

  const inSaveScope = useSaveScopeParticipant(dirty && valid, save)
  const set = (patch: Partial<KingOfTheHillRules>) => { setSaved(false); setRules((current) => (current ? { ...current, ...patch } : current)) }
  const label = 'text-xs font-black uppercase tracking-wide opacity-70'
  // `text-inherit`: globals.css colours every <select> for a dark menu, which is white on white in light mode here.
  const field = 'min-h-[46px] w-full rounded-xl border border-white/20 bg-transparent px-3 text-[15px] text-inherit'

  return (
    <section className="mx-auto max-w-2xl space-y-5 p-1" data-testid="koth-rules-editor">
      <div>
        {!inSaveScope ? <h2 className="text-2xl font-black">{T('King of the Hill rules')}</h2> : null}
        <p className="mt-1 text-sm leading-6 opacity-80">
          {T('A change is played from the next time the crown is decided. This week’s bonus stays as it was announced.')}
        </p>
      </div>
      {loading ? <p role="status" className="text-sm opacity-80">{T('Loading the King of the Hill rules…')}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-rose-400/50 bg-rose-500/10 p-3 text-sm">{T(error)}</p> : null}
      {draft && rules ? (
        <>
          <div className="space-y-1" data-testid="koth-rules-base">
            <p className={label}>{T('League type')}</p>
            <p className="text-sm font-semibold">{kothBaseText(rules.baseFormat, t).label}</p>
            <p className="text-xs opacity-70">{T('Redraft or Keeper is chosen when the league is created.')}</p>
          </div>

          <fieldset className="space-y-2">
            <legend className={label}>{T('How the King keeps the crown')}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {KOTH_CROWN_MODES.map((mode) => {
                const selected = rules.crownMode === mode.id
                const text = kothCrownModeText(mode.id, t)
                return (
                  <button key={mode.id} type="button" role="radio" aria-checked={selected}
                    onClick={() => set({ crownMode: mode.id })}
                    className={`flex min-h-12 flex-col items-start gap-1 rounded-xl border p-3 text-left ${selected ? 'border-violet-400 bg-violet-500/15' : 'border-white/20'}`}
                    data-testid={`koth-rules-mode-${mode.id}`}>
                    <span className="text-sm font-bold">{text.label}</span>
                    <span className="text-xs opacity-75">{text.hint}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2">
              <span className={label}>{T('King’s weekly bonus (points)')}</span>
              <input type="number" inputMode="decimal" step="0.5" min={KOTH_CROWN_BONUS_MIN} max={KOTH_CROWN_BONUS_MAX}
                value={bonusText} aria-invalid={!bonusValid} className={field} data-testid="koth-rules-bonus"
                onChange={(event) => { setSaved(false); setBonusText(event.target.value) }} />
              {bonusHint ? <span className="block text-xs opacity-70" data-testid="koth-rules-bonus-hint">{T(bonusHint)}</span> : null}
              {!bonusValid ? (
                <span role="alert" className="block text-xs font-semibold text-rose-300">
                  {T(`Enter a bonus from ${KOTH_CROWN_BONUS_MIN} to ${KOTH_CROWN_BONUS_MAX} points.`)}
                </span>
              ) : null}
            </label>
            <label className="space-y-2">
              <span className={label}>{T('Players a dethroned King loses')}</span>
              <select value={rules.dropCount} className={field} data-testid="koth-rules-drops"
                onChange={(event) => set({ dropCount: Number(event.target.value) })}>
                {Array.from({ length: KOTH_DROP_COUNT_MAX - KOTH_DROP_COUNT_MIN + 1 }, (_, i) => KOTH_DROP_COUNT_MIN + i).map((count) => (
                  <option key={count} value={count}>{count === 0 ? T('None') : count}</option>
                ))}
              </select>
              <span className="block text-xs opacity-70">{T('Their top scorers of that week, one from each position.')}</span>
            </label>
          </div>

          <div className="space-y-1">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold">
              <input type="checkbox" checked={rules.playoffDrops} disabled={rules.dropCount === 0}
                onChange={(event) => set({ playoffDrops: event.target.checked })} data-testid="koth-rules-playoff-drops" />
              <span>{T('A King dethroned in the playoffs also loses players')}</span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold">
              <input type="checkbox" checked={rules.playoffBonus} disabled={draft.crownBonus === 0}
                onChange={(event) => set({ playoffBonus: event.target.checked })} data-testid="koth-rules-playoff-bonus" />
              <span>{T('The King’s bonus counts in playoff games')}</span>
            </label>
          </div>

          {bestBallSwitch !== 'not_offered' ? (
            <label className={`flex min-h-12 items-start gap-3 rounded-xl border p-3 text-sm ${rules.bestBall ? 'border-violet-400 bg-violet-500/15' : 'border-white/20'} ${bestBallSwitch === 'open' ? 'cursor-pointer' : ''}`}>
              <input type="checkbox" className="mt-1" checked={rules.bestBall} disabled={bestBallSwitch !== 'open'}
                onChange={(event) => set({ bestBall: event.target.checked })} data-testid="koth-rules-best-ball" />
              <span className="min-w-0">
                <span className="block font-bold">{T('Best ball lineups')}</span>
                <span className="mt-1 block text-xs leading-5 opacity-75">{T('Nobody sets a lineup. Each week every team is scored on its best possible lineup from its players’ points. The crown, waivers and trades work the same.')}</span>
                <span className="mt-1 block text-xs opacity-75" data-testid="koth-rules-best-ball-when">{T(bestBallSwitch === 'open' ? 'You can change this until the draft starts.' : 'Locked once the draft starts.')}</span>
              </span>
            </label>
          ) : null}

          <div className="rounded-xl border border-violet-400/30 bg-violet-500/10 p-4" data-testid="koth-rules-season">
            <p className="text-sm font-black">{T('How the season plays with these rules')}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6 opacity-90">
              {kingOfTheHillRuleLines(draft, t).map((line) => <li key={line}>{line}</li>)}
            </ol>
          </div>

          {saved ? <p role="status" className="text-sm font-semibold text-emerald-300" data-testid="koth-rules-saved">{T('Saved. The league plays these rules from the next crown decision.')}</p> : null}
          {!inSaveScope ? (
            <button type="button" onClick={() => void save()} disabled={!valid || !dirty || saving}
              className="min-h-[48px] w-full rounded-xl bg-violet-600 px-4 py-3 text-sm font-black text-white disabled:opacity-50"
              data-testid="koth-rules-save">
              {T(saving ? 'Saving…' : 'Save King of the Hill rules')}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
