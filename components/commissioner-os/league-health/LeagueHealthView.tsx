'use client'

import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { KpiCard, RecommendationCard, InfoCard, ActivityMixDonut } from '@/components/commissioner-os/cards'
import { participationSlices } from '@/lib/commissioner-ui/charts/deriveChartSeries'
import { getSeverityStyle, SEVERITY_LABELS } from '@/components/commissioner-os/cards/severityStyles'
import { EmptyState } from '@/components/commissioner-os/states'
import { PreviewDataBanner } from '@/components/commissioner-os/PreviewDataBanner'
import type { CommissionerDataMode } from '@/lib/commissioner-ui/demo-mode/constants'
import type { CommissionerRecommendationContract } from '@/lib/commissioner-ui/contracts'
import type { LeagueHealthDetail, LeagueHealthRisk, LeagueHealthEvidencePoint } from '@/lib/commissioner-ui/league-health/decision-os-client'
import { ShieldCheck } from 'lucide-react'
import { allClearCopy } from '@/lib/commissioner-ui/allClear'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { cardsCopy, cosLoaderText, severityLabelText } from '@/lib/commissioner-os/i18n/cardsCopy'
import { allClearText } from '@/lib/commissioner-os/i18n/shellCopy'
import type { SeverityTier } from '@/lib/commissioner-ui/tokens/colors'

interface LeagueHealthViewProps {
  detail: LeagueHealthDetail
  risks: LeagueHealthRisk[]
  evidence: LeagueHealthEvidencePoint[]
  recommendations: CommissionerRecommendationContract[]
  dataMode: CommissionerDataMode
  /**
   * Whether `detail` is a real reading or the page's nothing-loaded fallback, and whether each list
   * was read. A failed read arrives as `[]`, so without these an outage reads as "in good shape".
   * Default true for direct renders; the page always passes them.
   */
  detailAvailable?: boolean
  risksRead?: boolean
  recommendationsRead?: boolean
}

/**
 * League Health owns all League Health intelligence — this component
 * renders it, it never computes it. Every value arrives already computed
 * as props from the League Health Decision OS client.
 *
 * Spanish: the screen's own words through `cardsCopy`. Risks, evidence and the participation legend are
 * loader output (`league-health/decision-os-client`, `deriveChartSeries.ts` — each shared with another
 * screen), so they are built in English exactly as before and translated at render, whole, through
 * `cosLoaderText`. The all-clear sentences are `allClear.ts`'s, translated by shellCopy's `allClearText`
 * (shared with Mission Control).
 */
export function LeagueHealthView({ detail, risks, evidence, recommendations, dataMode, detailAvailable = true, risksRead = true, recommendationsRead = true }: LeagueHealthViewProps) {
  const { language } = useOptionalLanguage()
  const ui = (english: string) => cardsCopy(english, language)
  const loader = (text: string) => cosLoaderText(text, language)
  const severity = (tier: SeverityTier) => severityLabelText(tier, SEVERITY_LABELS[tier], language)
  /** allClear.ts's sentences through shellCopy's `allClearText`; this view's own title and reassurance pass in as `own`. */
  const ownAllClear = Object.fromEntries(
    ['No active risks.', 'No open recommendations.', 'The league is in good shape.'].map((english) => [english, ui(english)]),
  )
  const allClear = (copy: { title: string; description: string }) => ({
    title: allClearText(copy.title, language, ownAllClear),
    description: allClearText(copy.description, language, ownAllClear),
  })
  const healthTier = detailAvailable ? detail.tier : null
  const noRisks = allClear(allClearCopy({ emptyTitle: 'No active risks.', healthyDescription: 'The league is in good shape.', listName: 'risks', listRead: risksRead, healthTier }))
  const noRecommendations = allClear(allClearCopy({ emptyTitle: 'No open recommendations.', healthyDescription: 'The league is in good shape.', listName: 'recommendations', listRead: recommendationsRead, healthTier }))
  // Only worth a column if at least one risk carries it — see the header comment below.
  const showRiskAge = risks.some((risk) => risk.ageInDays != null)
  const participation = participationSlices(detail.participation).map((slice) => ({ ...slice, label: loader(slice.label) }))

  const recommendationCard = (rec: CommissionerRecommendationContract) => (
    <RecommendationCard
      key={rec.id}
      title={rec.title}
      rationale={rec.rationale}
      severity={rec.severity}
      confidence={rec.confidence}
      expectedImpact={rec.expectedImpact}
      primaryActionLabel={rec.primaryActionLabel}
    />
  )
  const more = recommendations.length - 3

  return (
    <div className="space-y-4">
      <PreviewDataBanner mode={dataMode} />

      <section aria-labelledby="league-health-actions">
        <h2 id="league-health-actions" className="mb-2 text-sm font-semibold">
          {language === 'es' ? 'Qué necesita tu atención' : 'What needs your attention'}
        </h2>
        {recommendations.length === 0 ? (
          <EmptyState title={noRecommendations.title} description={noRecommendations.description} />
        ) : (
          <div className="space-y-3">
            {recommendations.slice(0, 3).map(recommendationCard)}
            {more > 0 && (
              <details className="rounded-xl border p-3">
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
                  {language === 'es'
                    ? `Ver ${more} ${more === 1 ? 'recomendación más' : 'recomendaciones más'}`
                    : `See ${more} more ${more === 1 ? 'recommendation' : 'recommendations'}`}
                </summary>
                <div className="space-y-3">{recommendations.slice(3).map(recommendationCard)}</div>
              </details>
            )}
          </div>
        )}
      </section>

      {risks.length === 0 ? (
        risksRead && recommendationsRead && recommendations.length === 0
          ? <p className="text-sm" style={{ color: 'var(--muted)' }}>{noRisks.title}</p>
          : <EmptyState icon={ShieldCheck} title={noRisks.title} description={noRisks.description} />
      ) : (
        <details className="min-w-0 rounded-xl border p-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold"><span>{ui('Risk Analysis')}</span> · {risks.length}</summary>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{ui('Risk')}</TableHead>
                <TableHead>{ui('Category')}</TableHead>
                <TableHead>{ui('Severity')}</TableHead>
                {showRiskAge ? <TableHead>{ui('Age')}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {risks.map((risk) => (
                <TableRow key={risk.id}>
                  <TableCell className="whitespace-normal">{loader(risk.description)}</TableCell>
                  <TableCell className="whitespace-normal">{loader(risk.category)}</TableCell>
                  <TableCell>
                    <span style={{ color: getSeverityStyle(risk.severity).text }}>{severity(risk.severity)}</span>
                  </TableCell>
                  {showRiskAge ? <TableCell>{risk.ageInDays == null ? '—' : ui(`${risk.ageInDays}d`)}</TableCell> : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>
      )}

      <details className="rounded-xl border p-3" data-testid="league-health-evidence">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
          {language === 'es' ? 'Ver puntuación y datos' : 'See health score and evidence'}
        </summary>
        <div className="space-y-4">
          {detailAvailable ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <KpiCard label={ui('League Health Score')} value={String(detail.score)} severity={detail.tier} />
                <KpiCard label={ui('Retention risk')} value={severity(detail.retentionRisk)} severity={detail.retentionRisk} />
                <KpiCard label={loader('Commissioner load')} value={severity(detail.commissionerWorkload)} severity={detail.commissionerWorkload} />
                <KpiCard label={ui('Inputs available')} value={`${detail.completeness}%`} />
              </div>
              {participation.length > 0 && (
                <InfoCard title={ui('Manager participation')}>
                  <p className="text-sm"><span>{ui('Managers active in window')}</span>{' · '}<strong>{ui(`${detail.participation.activeManagers} of ${detail.participation.totalManagers}`)}</strong></p>
                  <ActivityMixDonut
                    slices={participation}
                    height={200}
                    ariaLabel={ui(`${detail.participation.activeManagers} of ${detail.participation.totalManagers} managers seen active in the intelligence window`)}
                  />
                </InfoCard>
              )}
              <InfoCard title={ui('Data quality')}>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  {ui('How much of what the intelligence pipeline wanted for this league it actually had. A property of the inputs, not a confidence rating for any single finding above.')}
                </p>
              </InfoCard>
            </>
          ) : (
            <p className="text-sm" role="status">
              {language === 'es' ? 'La puntuación todavía no está disponible.' : 'The league health score is unavailable.'}
            </p>
          )}
          <InfoCard title={ui('What drives this score')}>
            {evidence.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--muted)' }}>{ui('No narrative signals were available for this league.')}</p>
            ) : (
              <ul className="space-y-2">
                {evidence.map((point) => (
                  <li key={`${point.label}:${point.detail}`}>
                    <strong className="block text-xs">{loader(point.label)}</strong>
                    <span className="text-xs">{loader(point.detail)}</span>
                  </li>
                ))}
              </ul>
            )}
          </InfoCard>
        </div>
      </details>
    </div>
  )
}
