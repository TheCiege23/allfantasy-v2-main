'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { compareHref, type CareerCompare, type CompareOption } from '@/lib/core-app/careerCompare'
import { careerPartMessages } from '@/lib/core-app/messages/careerParts'
import { useMessages } from '@/components/i18n/useMessages'
import { askChimmyAboutCareer } from './CareerAskChimmy'

/**
 * `?view=compare` — two slices of one career side by side (live-career plan, phase 5).
 *
 * Built for the desktop frame first — two named columns with the stronger side marked per row —
 * and it holds at every width: three narrow columns fit a phone, and the pickers stack. Each pick
 * is a navigation, so a comparison is a link someone can send.
 */

const GROUPS: CompareOption['group'][] = ['Career', 'Platforms', 'Leagues', 'Seasons', 'Sports']

type PartWords = typeof careerPartMessages.en

/** Every other option is a name or a year; only "the whole career" is a phrase. */
const sideLabel = (side: { spec: string; label: string }, m: PartWords): string =>
  side.spec === 'all' ? m.wholeCareer : side.label

function SidePicker({
  id,
  label,
  value,
  options,
  onPick,
}: {
  id: string
  label: string
  value: string
  options: CompareOption[]
  onPick: (spec: string) => void
}) {
  const m = useMessages(careerPartMessages)
  return (
    <label className="af-crc-pick" htmlFor={id}>
      <span className="af-crc-picklabel">{label}</span>
      <select id={id} value={value} onChange={(e) => onPick(e.target.value)}>
        {GROUPS.map((g) => {
          const opts = options.filter((o) => o.group === g)
          if (opts.length === 0) return null
          return (
            <optgroup key={g} label={m[`group_${g}`]}>
              {opts.map((o) => (
                <option key={o.spec} value={o.spec}>
                  {sideLabel(o, m)}
                </option>
              ))}
            </optgroup>
          )
        })}
      </select>
    </label>
  )
}

export function CareerCompareView({ compare }: { compare: CareerCompare | null }) {
  const router = useRouter()
  const m = useMessages(careerPartMessages)
  if (!compare) {
    return (
      <div className="af-cr-empty">
        <p className="af-cr-empty-t">{m.compareFailed}</p>
        <p className="af-cr-empty-b">{m.compareFailedWhy}</p>
      </div>
    )
  }
  const { a, b, rows, options } = compare
  const same = a.spec === b.spec
  const nameA = sideLabel(a, m)
  const nameB = sideLabel(b, m)
  const ask = m.compareAsk(nameA, nameB)

  return (
    <div className="af-crx-stack af-crc">
      <p className="af-crx-lede">
        {m.compareLede}
      </p>

      <div className="af-crc-pickers">
        <SidePicker id="af-crc-a" label={m.compare} value={a.spec} options={options} onPick={(s) => router.push(compareHref(s, b.spec))} />
        <Link className="af-crc-swap" href={compareHref(b.spec, a.spec)} aria-label={m.swapSides}>
          ⇄
        </Link>
        <SidePicker id="af-crc-b" label={m.compareWith} value={b.spec} options={options} onPick={(s) => router.push(compareHref(a.spec, s))} />
      </div>

      {same ? <p className="af-crl-foot">{m.sameSides}</p> : null}

      <div className="af-crx-tablewrap">
        <table className="af-crx-table af-crc-table">
          <caption className="af-crc-cap">
            {m.comparedWith(nameA, nameB)}
          </caption>
          <thead>
            <tr>
              <th scope="col">{m.colMeasure}</th>
              <th scope="col">{nameA}</th>
              <th scope="col">{nameB}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{m[`row_${r.key}`]}</th>
                <td data-better={r.better === 'a' ? '' : undefined}>{r.a}</td>
                <td data-better={r.better === 'b' ? '' : undefined}>{r.b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="af-crc-foot">
        <p className="af-crl-foot">
          {m.compareFoot}
        </p>
        <button type="button" className="af-crl-chip" onClick={() => askChimmyAboutCareer(ask)}>
          ✦ {m.askGap}
        </button>
      </div>
    </div>
  )
}
