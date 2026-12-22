'use client'

/**
 * Commissioner editor for a Salary Cap league's rules after creation. Sends only the fields that changed to
 * PATCH /api/leagues/[leagueId]/salary-cap/config, which validates them (lib/salary-cap/configPatch.ts).
 */

import { useMemo, useState } from 'react'
import { TAG_WINDOW_MAX_AHEAD_MS, easternDayOf } from '@/lib/salary-cap/tagWindow'
import type { SalaryCapSummary } from './types'

type Config = SalaryCapSummary['config']

type NumberField = {
  key: keyof Config
  label: string
  prefix?: string
  suffix?: string
  step?: number
  /** Shown only while this toggle is on. */
  when?: keyof Config
}

const TOGGLES: Array<{ key: keyof Config; label: string; hint: string }> = [
  { key: 'deadMoneyEnabled', label: 'Dead money', hint: 'Cutting a player still costs cap space.' },
  { key: 'rolloverEnabled', label: 'Rollover', hint: 'Unused cap space carries into next season.' },
  { key: 'capFloorEnabled', label: 'Cap floor', hint: 'Teams must spend at least this much.' },
  { key: 'extensionsEnabled', label: 'Extensions', hint: 'One per team per season, up to 3 added seasons.' },
  { key: 'franchiseTagEnabled', label: 'Franchise tag', hint: 'Keep one expiring player for a year.' },
  { key: 'weightedLotteryEnabled', label: 'Weighted lottery', hint: 'Worst teams get better odds at top picks.' },
  { key: 'rookieOptionEnabled', label: 'Rookie options', hint: 'Keep a drafted rookie one season past the rookie contract.' },
  { key: 'restrictedFreeAgencyEnabled', label: 'Restricted free agency', hint: 'Tender an ending contract. If another team offers more, match it or take their pick.' },
  { key: 'holdbackUntilDraftsFinish', label: 'Lock the auction holdback', hint: 'No one can spend it on waivers until every draft is finished.' },
]

const NUMBERS: NumberField[] = [
  { key: 'startupCap', label: 'Salary cap', prefix: '$' },
  { key: 'retentionAllowance', label: 'Offseason retention only', prefix: '$' },
  { key: 'capGrowthPercent', label: 'Yearly cap growth', suffix: '%', step: 0.5 },
  { key: 'minimumSalary', label: 'Minimum salary', prefix: '$' },
  { key: 'contractMinYears', label: 'Shortest contract', suffix: 'yrs' },
  { key: 'contractMaxYears', label: 'Longest contract', suffix: 'yrs' },
  { key: 'rookieContractYears', label: 'Round two rookie years', suffix: 'yrs' },
  { key: 'auctionHoldback', label: 'Auction holdback', prefix: '$' },
  { key: 'deadMoneyPercentPerYear', label: 'Dead money per later year', suffix: '%', step: 5, when: 'deadMoneyEnabled' },
  { key: 'rolloverMax', label: 'Most space carried over', prefix: '$', when: 'rolloverEnabled' },
  { key: 'capFloorAmount', label: 'Cap floor', prefix: '$', when: 'capFloorEnabled' },
]

/** Finer contract rules. Folded away: every one has a default that suits most leagues. */
const MORE_NUMBERS: NumberField[] = [
  { key: 'bidDiscountPercentPerYear', label: 'Salary discount per extra season bid', suffix: '%', step: 0.5 },
  { key: 'practiceSquadCapPercent', label: 'Practice squad counts', suffix: '% of salary', step: 5 },
  { key: 'deadMoneyCurrentPercent', label: 'Dead money this season', suffix: '%', step: 5, when: 'deadMoneyEnabled' },
  { key: 'practiceSquadDeadPercent', label: 'Practice squad dead money', suffix: '%', step: 5, when: 'deadMoneyEnabled' },
  { key: 'tenderRaisePercent', label: 'Tender raise over this season', suffix: '%', step: 5, when: 'restrictedFreeAgencyEnabled' },
  { key: 'tenderCompensationRound', label: 'Pick round if not matched (0 = no pick)', when: 'restrictedFreeAgencyEnabled' },
  { key: 'tenderMatchDays', label: 'Time to match an offer', suffix: 'days', when: 'restrictedFreeAgencyEnabled' },
]

const FUTURE_DRAFT = [
  { value: 'linear', label: 'Linear' },
  { value: 'snake', label: 'Snake' },
  { value: 'auction', label: 'Auction' },

]

export function SalaryCapSettingsEditor({
  leagueId,
  config,
  onSaved,
  onCancel,
}: {
  leagueId: string
  config: Config
  onSaved: () => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<Config>({ ...config, capFloorEnabled: !!config.capFloorEnabled, capFloorAmount: config.capFloorAmount ?? null })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The tag window's closing day (11:59 PM Eastern), as the date field shows it; '' is no end date.
  const savedTagDay = config.offseasonPhaseEndsAt ? easternDayOf(config.offseasonPhaseEndsAt) : ''
  const [tagDay, setTagDay] = useState(savedTagDay)
  const savedRetentionDay = config.retentionDeadline ? easternDayOf(config.retentionDeadline) : ''
  const [retentionDay, setRetentionDay] = useState(savedRetentionDay)
  const savedExtensionDay = config.extensionWindowEndsAt ? easternDayOf(config.extensionWindowEndsAt) : ''
  const [extensionDay, setExtensionDay] = useState(savedExtensionDay)
  const [today] = useState(() => easternDayOf(new Date()))
  const [lastDay] = useState(() => easternDayOf(new Date(Date.now() + TAG_WINDOW_MAX_AHEAD_MS - 86_400_000)))
  // A saved day that has already passed keeps the window shut until the commissioner moves or removes it.
  const savedEndPassed = !!config.offseasonPhaseEndsAt && Date.parse(config.offseasonPhaseEndsAt) <= Date.now()

  const changed = useMemo(() => {
    const out: Record<string, unknown> = {}
    for (const { key } of [...TOGGLES, ...NUMBERS, ...MORE_NUMBERS, { key: 'futureDraftType' as keyof Config }]) {
      const before = key === 'capFloorEnabled' ? !!config.capFloorEnabled : key === 'capFloorAmount' ? config.capFloorAmount ?? null : config[key]
      if (draft[key] !== before) out[key] = draft[key]
    }
    if (tagDay !== savedTagDay) out.tagWindowEndsOn = tagDay || null
    if (retentionDay !== savedRetentionDay || (draft.retentionAllowance === 0 && config.retentionAllowance)) {
      out.retentionEndsOn = draft.retentionAllowance ? retentionDay || null : null
    }
    if (extensionDay !== savedExtensionDay) out.extensionDeadlineOn = extensionDay || null
    return out
  }, [config, draft, retentionDay, savedRetentionDay, tagDay, savedTagDay, extensionDay, savedExtensionDay])

  const set = <K extends keyof Config>(key: K, value: Config[K]) => {
    setError(null)
    setDraft(prev => ({ ...prev, [key]: value }))
  }

  async function save() {
    if (!Object.keys(changed).length) return onCancel()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/salary-cap/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changed),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'Could not save. Try again.')
        return
      }
      onSaved()
    } catch {
      setError('Could not save. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  const numberField = (f: NumberField) => {
    const value = draft[f.key] as number | null | undefined
    const id = `sc-rule-${String(f.key)}`
    return (
      <label key={String(f.key)} htmlFor={id} className="block">
        <span className="text-sm text-[var(--text2)]">{f.label}</span>
        <span className="mt-1 flex min-h-11 items-center rounded-xl border border-[var(--line)] bg-black/20 px-3 focus-within:border-[var(--accent)]">
          {f.prefix ? <span className="text-[var(--muted)]">{f.prefix}</span> : null}
          <input
            id={id}
            type="number"
            inputMode="decimal"
            step={f.step ?? 1}
            value={value ?? ''}
            onChange={e => set(f.key, (e.target.value === '' ? null : Number(e.target.value)) as never)}
            className="w-full min-w-0 border-0 bg-transparent px-1 py-2 text-base text-[var(--text)] outline-none focus:ring-0"
          />
          {f.suffix ? <span className="shrink-0 text-sm text-[var(--muted)]">{f.suffix}</span> : null}
        </span>
      </label>
    )
  }

  return (
    <section
      aria-labelledby="salary-cap-edit-rules"
      className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6"
    >
      <h2 id="salary-cap-edit-rules" className="text-lg font-semibold text-[var(--text)]">Edit league rules</h2>
      <p className="mt-1 text-sm text-[var(--text2)]">Changes apply right away. Contracts already signed keep their terms.</p>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {NUMBERS.filter(f => !f.when || draft[f.when]).map(numberField)}

        <label htmlFor="sc-rule-futureDraftType" className="block">
          <span className="text-sm text-[var(--text2)]">Future rookie draft</span>
          <select
            id="sc-rule-futureDraftType"
            value={draft.futureDraftType}
            onChange={e => set('futureDraftType', e.target.value)}
            className="mt-1 min-h-11 w-full rounded-xl border border-[var(--line)] bg-black/20 px-3 text-base text-[var(--text)]"
          >
            {FUTURE_DRAFT.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>

        {(draft.retentionAllowance ?? 0) > 0 && (
          <label htmlFor="sc-rule-retentionEndsOn" className="block sm:col-span-2">
            <span className="text-sm font-medium">Offseason retention deadline</span>
            <input
              id="sc-rule-retentionEndsOn"
              type="date"
              required
              min={today}
              max={lastDay}
              value={retentionDay}
              onChange={e => { setError(null); setRetentionDay(e.target.value) }}
              className="mt-1 min-h-11 w-full min-w-0 rounded-xl border border-[var(--line)] bg-black/20 px-3 text-base text-[var(--text)]"
            />
            <span className="mt-1 block text-xs text-[var(--muted)]">
              Teams must be back under the cap by 11:59 PM Eastern on this date. Set the allowance to zero to remove it.
            </span>
          </label>
        )}
        {draft.franchiseTagEnabled || draft.restrictedFreeAgencyEnabled ? (
          <div className="block sm:col-span-2" data-testid="sc-rule-tag-window">
            <label htmlFor="sc-rule-tagWindowEndsOn" className="text-sm text-[var(--text2)]">{draft.restrictedFreeAgencyEnabled ? 'Tag and tender window closes' : 'Franchise tag window closes'}</label>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                id="sc-rule-tagWindowEndsOn"
                type="date"
                min={today}
                max={lastDay}
                value={tagDay}
                aria-describedby="sc-rule-tagWindowEndsOn-hint"
                onChange={e => { setError(null); setTagDay(e.target.value) }}
                className="min-h-11 min-w-[10.5rem] flex-1 rounded-xl border border-[var(--line)] bg-black/20 px-3 text-base text-[var(--text)] focus:border-[var(--accent)] focus:outline-none sm:max-w-xs"
              />
              {tagDay ? (
                <button
                  type="button"
                  onClick={() => { setError(null); setTagDay('') }}
                  className="min-h-11 shrink-0 rounded-xl border border-[var(--line)] px-4 text-sm text-[var(--text)]"
                >
                  Remove
                </button>
              ) : null}
            </div>
            <p id="sc-rule-tagWindowEndsOn-hint" className="mt-1 text-xs text-[var(--muted)]">
              {!tagDay
                ? 'No end date: the window stays open until the league renews.'
                : tagDay === savedTagDay && savedEndPassed
                  ? 'This day has passed, so the window is closed. Pick a new day or remove it to reopen the window.'
                  : 'Closes at 11:59 PM Eastern that day. Managers with ending contracts get a reminder in the last two days.'}
            </p>
          </div>
        ) : null}
      </div>

      <details className="mt-5 rounded-xl border border-[var(--line)] px-3" data-testid="sc-rule-more">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--text)]">More contract rules</summary>
        <div className="grid grid-cols-1 gap-4 pb-4 pt-2 sm:grid-cols-2">
          {MORE_NUMBERS.filter(f => !f.when || draft[f.when]).map(numberField)}
          {draft.extensionsEnabled ? (
            <label htmlFor="sc-rule-extensionDeadlineOn" className="block">
              <span className="text-sm text-[var(--text2)]">Last day to extend (optional)</span>
              <input
                id="sc-rule-extensionDeadlineOn"
                type="date"
                min={today}
                max={lastDay}
                value={extensionDay}
                onChange={e => { setError(null); setExtensionDay(e.target.value) }}
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--line)] bg-black/20 px-3 text-base text-[var(--text)]"
              />
            </label>
          ) : null}
        </div>
      </details>

      <ul className="mt-5 divide-y divide-[var(--line)] rounded-xl border border-[var(--line)]">
        {TOGGLES.map(t => {
          const on = !!draft[t.key]
          return (
            <li key={String(t.key)}>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                onClick={() => set(t.key, !on as never)}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2 text-left"
              >
                <span>
                  <span className="block text-sm font-medium text-[var(--text)]">{t.label}</span>
                  <span className="block text-xs text-[var(--muted)]">{t.hint}</span>
                </span>
                <span
                  aria-hidden
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-[var(--accent)]' : 'bg-[color-mix(in_srgb,var(--text)_30%,transparent)]'}`}
                >
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {error ? <p role="alert" className="mt-4 text-sm text-red-400">{error}</p> : null}

      <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="min-h-11 rounded-xl border border-[var(--line)] px-4 text-sm text-[var(--text)]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !Object.keys(changed).length}
          className="min-h-11 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-black disabled:opacity-50"
        >
          {saving ? 'Saving…' : Object.keys(changed).length ? `Save ${Object.keys(changed).length} change${Object.keys(changed).length === 1 ? '' : 's'}` : 'No changes'}
        </button>
      </div>
    </section>
  )
}
