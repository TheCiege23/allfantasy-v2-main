'use client'

import { getIntlLocale } from '@/lib/i18n/constants'
import Link from 'next/link'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { sportDisplayName } from '@/lib/league-settings-hub/sportProfile'

interface InvitePreviewCardProps {
  title: string
  description?: string | null
  sport?: string | null
  memberCount?: number | null
  maxMembers?: number | null
  expiresAt?: string | null
  notice?: string | null
  noticeTestId?: string
  destination?: { href: string; label: string }
  acceptLabel: string
  acceptDisabled: boolean
  onAccept?: () => void
}

const actionClass = 'inline-flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-60'

export function InvitePreviewCard({
  title,
  description,
  sport,
  memberCount,
  maxMembers,
  expiresAt,
  notice,
  noticeTestId,
  destination,
  acceptLabel,
  acceptDisabled,
  onAccept,
}: InvitePreviewCardProps) {
  const { language } = useOptionalLanguage()
  const es = language === 'es'
  const leagueSize = memberCount != null && maxMembers != null
    ? (es ? `${memberCount} de ${maxMembers} equipos` : `${memberCount} of ${maxMembers} teams`)
    : null
  const expiry = expiresAt ? new Date(expiresAt) : null
  const expiryText = expiry && !Number.isNaN(expiry.getTime())
    ? new Intl.DateTimeFormat(getIntlLocale(language), { dateStyle: 'medium', timeStyle: 'short' }).format(expiry)
    : null

  return (
    <section
      data-testid="invite-preview-card"
      className="rounded-2xl border p-5 sm:p-6"
      style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
    >
      <h1 className="break-words text-xl font-bold">{title}</h1>
      {notice ? <p data-testid={noticeTestId} className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>{notice}</p> : null}

      {onAccept ? (
        <button
          type="button"
          onClick={onAccept}
          disabled={acceptDisabled}
          data-testid="invite-accept-button"
          className={`mt-4 ${actionClass}`}
          style={{ background: 'var(--accent)', color: 'var(--bg)' }}
        >
          {acceptLabel}
        </button>
      ) : null}

      {destination ? (
        <Link
          href={destination.href}
          data-testid="invite-destination-link"
          className={`mt-4 ${actionClass}`}
          style={{ background: 'var(--accent)', color: 'var(--bg)' }}
        >
          {destination.label}
        </Link>
      ) : null}

      {description || sport || leagueSize || expiryText ? (
        <details className="mt-4 border-t text-sm" style={{ borderColor: 'var(--border)' }}>
          <summary className="min-h-11 cursor-pointer py-3 font-medium">
            {es ? 'Detalles de la invitación' : 'Invite details'}
          </summary>
          <div className="space-y-2 break-words pb-1" style={{ color: 'var(--muted)' }}>
            {description ? <p>{description}</p> : null}
            {sport ? <p>{sportDisplayName(sport) ?? sport}</p> : null}
            {leagueSize ? <p>{leagueSize}</p> : null}
            {expiresAt && expiryText ? (
              <p>{es ? 'Caduca el' : 'Expires'} <time dateTime={expiresAt}>{expiryText}</time></p>
            ) : null}
          </div>
        </details>
      ) : null}
    </section>
  )
}
