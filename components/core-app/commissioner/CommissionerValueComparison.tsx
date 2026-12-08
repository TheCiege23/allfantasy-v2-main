import { getAppIntlLocale } from '@/lib/i18n/appLocale'

export type ComparisonValue = { label: string; value: number }

export function CommissionerValueComparison({ values, label }: { values: readonly ComparisonValue[]; label: string }) {
  const extent = Math.max(...values.map((row) => row.value), 1)
  return <div className="af-ch-value-comparison" role="group" aria-label={label}>
    {values.map(({ label: name, value }, index) => <div key={index}>
      <span>{name}</span><strong>{value.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 2 })}</strong>
      <span className="af-ch-value-track" aria-hidden="true"><i data-series={index % 2} style={{ width: Math.max(0, value) / extent * 100 + '%' }} /></span>
    </div>)}
  </div>
}
