'use client'

import { readerLocale } from '@/lib/i18n/appLocale'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Coins, Loader2 } from 'lucide-react'
import { useTokenBalance } from '@/hooks/useTokenBalance'
import { useMessages } from '@/components/i18n/useMessages'
import { tokenBalanceMessages } from './tokenBalanceMessages'

/**
 * The viewer's Chimmy token balance.
 *
 * Two looks, one read. The default is the amber card on the purchase surface. `variant="panel"` is
 * the Settings › Billing card: it draws with the settings panel classes (`nsx-*`, scoped to
 * `.nocturne-settings`), so it sits in that screen's palette instead of bringing its own, and takes
 * the screen's own links as `footer`.
 *
 * A failed load shows a dash and a retry, never a zero: useTokenBalance hands back `null` so a
 * failure cannot be read as a real, verified empty balance.
 */
export function TokenBalanceWidget({ variant = 'default', footer }: { variant?: 'default' | 'panel'; footer?: ReactNode }) {
  const { balance, loading, error, refetch, isAdminBypassAccount } = useTokenBalance()
  const m = useMessages(tokenBalanceMessages)

  if (variant === 'panel') {
    return (
      <section className="nsx-panel nsx-stack" aria-label={m.label} data-testid="token-balance-widget">
        <div className="nsx-panel-head">
          <span className="nsx-row-icon" aria-hidden="true">
            <Coins />
          </span>
          <div className="nsx-panel-copy">
            <h3 className="nsx-panel-title">{m.panelTitle}</h3>
            <p className="nsx-panel-desc">{m.panelDesc}</p>
          </div>
        </div>
        <div className="nsx-token-balance" aria-live="polite">
          {loading ? (
            <span className="nsx-hint">
              <Loader2 className="nsx-spin" aria-hidden="true" /> {m.loading}
            </span>
          ) : error || balance == null ? (
            <>
              <span className="nsx-token-count" data-empty="true" data-testid="token-balance-widget-unavailable">
                —
              </span>
              <span className="nsx-msg" data-tone="warn">
                {m.unavailable}
              </span>
            </>
          ) : (
            <>
              <span className="nsx-token-count">{balance.toLocaleString(readerLocale())}</span>
              <span className="nsx-token-unit">{m.available}</span>
            </>
          )}
        </div>
        {isAdminBypassAccount && (
          <p className="nsx-hint" data-testid="token-balance-widget-bypass-notice">
            {m.bypass}
          </p>
        )}
        <div className="nsx-actions">
          {error ? (
            <button type="button" onClick={() => void refetch()} className="ns-btn-ghost" data-testid="token-balance-widget-retry">
              {m.retry}
            </button>
          ) : null}
          {footer}
        </div>
      </section>
    )
  }

  return (
    <section
      className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-3"
      aria-label={m.label}
      data-testid="token-balance-widget"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Coins className="h-4 w-4 text-amber-300" />
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-amber-100/90">{m.title}</p>
        </div>
        <Link
          href="/tokens"
          className="rounded-md border border-amber-200/35 bg-black/20 px-2 py-1 text-[11px] text-amber-100 hover:bg-black/30"
          data-testid="token-balance-widget-open"
        >
          {m.open}
        </Link>
      </div>
      <div className="mt-2 flex items-center gap-2">
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-amber-200/80" />
        ) : error || balance == null ? (
          <span className="text-xl font-semibold text-amber-100/50 tabular-nums" data-testid="token-balance-widget-unavailable">
            —
          </span>
        ) : (
          <span className="text-xl font-semibold text-amber-100 tabular-nums">{balance}</span>
        )}
        <span className="text-xs text-amber-100/75">{m.available}</span>
      </div>
      {isAdminBypassAccount && (
        <p className="mt-1.5 text-[11px] text-amber-100/50 italic" data-testid="token-balance-widget-bypass-notice">
          {m.bypass}
        </p>
      )}
      {error ? (
        <button
          type="button"
          onClick={() => void refetch()}
          className="mt-2 rounded-md border border-amber-200/35 bg-black/20 px-2 py-1 text-[11px] text-amber-100 hover:bg-black/30"
          data-testid="token-balance-widget-retry"
        >
          {m.retry}
        </button>
      ) : null}
    </section>
  )
}
