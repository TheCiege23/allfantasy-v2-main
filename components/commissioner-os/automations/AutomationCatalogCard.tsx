import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import Link from 'next/link'
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { getSeverityStyle, SEVERITY_LABELS } from '@/components/commissioner-os/cards'
import { AUTOMATION_STATUS_LABELS, AUTOMATION_CATEGORY_LABELS } from './automationLabels'
import type { AutomationCatalogEntry } from '@/lib/commissioner-ui/automations/decision-os-client'
import { shortDate } from '@/components/commissioner-os/primitives/pinnedTime'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import {
  automationText,
  lastRanText,
  relatedLinkText,
  toggleAriaText,
  toolsText,
} from '@/lib/commissioner-os/i18n/toolsCopy'
import { severityLabelText } from '@/lib/commissioner-os/i18n/cardsCopy'

interface AutomationCatalogCardProps {
  automation: AutomationCatalogEntry
  enabled: boolean
  onToggle?: (checked: boolean) => void
  onViewHistory: () => void
}

/**
 * Health (colored severity badge) and status (neutral pill, driven by the
 * live `enabled` toggle state rather than the original fetched value) are
 * kept visually distinct — a running automation can still be unhealthy,
 * and a disabled one can still have a clean history.
 *
 * The card is a `role="group"` named by its own title. Every card renders the
 * same controls (a Switch, a View History button), so "this automation's
 * toggle" is only expressible as a named region — for a screen reader and for
 * a test alike. It replaces a `closest('[class*=…]')` selector that went red on
 * a purely visual change; see `__tests__/commissioner-os-automations.test.tsx`.
 * `useId` rather than `automation.id` because an `aria-labelledby` value is a
 * space-separated id list, and ids from the live ledger are not ours to trust.
 */
export function AutomationCatalogCard({ automation, enabled, onToggle, onViewHistory }: AutomationCatalogCardProps) {
  const style = getSeverityStyle(automation.health)
  const titleId = useHydrationSafeId()
  const { language } = useOptionalLanguage()
  const name = automationText(automation.name, language)

  return (
    <Card role="group" aria-labelledby={titleId} style={{ borderColor: style.border }}>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle id={titleId}>{name}</CardTitle>
            <p className="mt-1 text-xs" style={{ color: 'var(--muted2)' }}>
              {toolsText(AUTOMATION_CATEGORY_LABELS[automation.category], language)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
              style={{ background: 'var(--panel2)', color: 'var(--muted)', border: '1px solid var(--border)' }}
            >
              {toolsText(AUTOMATION_STATUS_LABELS[enabled ? 'enabled' : 'disabled'], language)}
            </span>
            <Badge style={{ background: style.bg, color: style.text, borderColor: style.border }}>{severityLabelText(automation.health, SEVERITY_LABELS[automation.health], language)}</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          {automationText(automation.description, language)}
        </p>
        <p className="text-xs" style={{ color: 'var(--muted2)' }}>
          {automationText(automation.schedule.description, language)}
        </p>
        {automation.lastRunAt && (
          <p className="text-xs" style={{ color: 'var(--muted2)' }}>
            {lastRanText(shortDate(automation.lastRunAt), automation.successRatePercent, automation.totalRunsCount, language)}
          </p>
        )}
        {automation.relatedLinks.length > 0 && (
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {automation.relatedLinks.map((link) => (
              <li key={link.href + link.label}>
                <Link href={link.href} className="focus-ring link-themed text-xs">
                  {relatedLinkText(link.label, language)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <CardFooter className={onToggle ? 'items-center justify-between gap-2' : 'items-center justify-end'}>
        {onToggle && <Switch checked={enabled} onCheckedChange={onToggle} aria-label={toggleAriaText(enabled, name, language)} />}
        <Button size="sm" variant="outline" onClick={onViewHistory}>
          {toolsText('View History', language)}
        </Button>
      </CardFooter>
    </Card>
  )
}
