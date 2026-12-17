'use client'

import { useEffect, useState } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { useMessages } from '@/components/i18n/useMessages'
import { contractYearChoices, salaryForBid } from '@/lib/salary-cap/contractTerms'

export type ContractTerms = {
  contractMinYears: number
  contractMaxYears: number
  rookieContractYears: number
  minimumSalary: number
  bidDiscountPercentPerYear: number
}

/** The contract lengths this league's bids may offer. Null until loaded, and for any league without contracts. */
export function useContractTerms(leagueId: string | null | undefined, salaryCap: boolean): ContractTerms | null {
  const [terms, setTerms] = useState<ContractTerms | null>(null)
  useEffect(() => {
    setTerms(null)
    if (!leagueId || !salaryCap) return
    const controller = new AbortController()
    // Without the terms a bid still signs the league's default length, so a failed read only hides the choice.
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/salary-cap/config`, { cache: 'no-store', signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(body => { if (body && Number.isInteger(body.contractMinYears) && Number.isInteger(body.contractMaxYears)) setTerms(body) })
      .catch(() => {})
    return () => controller.abort()
  }, [leagueId, salaryCap])
  return terms
}

const MESSAGES = {
  en: {
    label: 'Contract length',
    years: (n: number): string => (n === 1 ? '1 yr' : `${n} yrs`),
    signs: (salary: number, years: number): string => `Your bid signs at $${salary} ${years === 1 ? 'for one season' : `a season for ${years} seasons`}.`,
    terms: (salary: number, years: number): string => `${years === 1 ? '1 yr' : `${years} yrs`} at $${salary}`,
  },
  es: {
    label: 'Duración del contrato',
    years: (n: number): string => (n === 1 ? '1 año' : `${n} años`),
    terms: (salary: number, years: number): string => `${years === 1 ? '1 año' : `${years} años`} por $${salary}`,
    signs: (salary: number, years: number): string => `Tu puja firma por $${salary} ${years === 1 ? 'por una temporada' : `por temporada durante ${years} temporadas`}.`,
  },
}

/** The contract another manager's bid offers: "3 yrs at $17". */
export function ContractBidNote({ terms, bid, years }: { terms: ContractTerms; bid: number; years: number }) {
  const m = useMessages(MESSAGES)
  return <>{m.terms(salaryForBid(terms, bid, years), years)}</>
}

/** How many seasons a bid offers, and the salary it would sign for. Hidden when the league allows one length. */
export function ContractYearsPicker({ terms, years, onChange, bid, disabled }: {
  terms: ContractTerms
  years: number
  onChange: (years: number) => void
  bid: number | null
  disabled?: boolean
}) {
  const m = useMessages(MESSAGES)
  const choices = contractYearChoices(terms)
  // The draft room draws its stage once for desktop and once for phones, so the label cannot have a fixed id.
  const labelId = useHydrationSafeId()
  // Text inherits its colour: the waiver drawer follows light and dark mode, the draft room is always dark.
  return (
    <div data-testid="contract-years-picker">
      {choices.length > 1 ? (
        <>
          <p className="mb-1.5 text-xs opacity-80" id={labelId}>{m.label}</p>
          <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
            {choices.map(choice => (
              <button key={choice} type="button" aria-pressed={choice === years} disabled={disabled} onClick={() => onChange(choice)}
                className="min-h-11 min-w-14 rounded-lg border border-[color-mix(in_srgb,currentColor_35%,transparent)] px-3 text-sm font-semibold text-inherit aria-pressed:border-cyan-300 aria-pressed:bg-cyan-300 aria-pressed:text-[#04121a] disabled:opacity-50">
                {m.years(choice)}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {bid != null ? <p className="mt-1.5 text-xs opacity-90" role="status">{m.signs(salaryForBid(terms, bid, years), years)}</p> : null}
    </div>
  )
}
