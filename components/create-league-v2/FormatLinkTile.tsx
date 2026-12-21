import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { comingSoonLabel, formatLinkCopy, type FormatLink } from '@/lib/create-league-v2/format-links'

/**
 * A format tile that goes somewhere else instead of selecting a format (lib/create-league-v2/format-links.ts).
 * It is a link, not a button: nothing on this form changes, and it never reads as "selected".
 * Sized and laid out like the specialty tiles beside it (CreateLeagueVideoTile) from `sm` up. On a phone it
 * takes the full row: in a half-width column "Tournament" did not fit a 280px cover screen.
 */
export function FormatLinkTile({ link, language }: { link: FormatLink; language: string }) {
  const { title, hint } = formatLinkCopy(link, language)
  return (
    <Link
      href={link.href}
      data-testid={`g30-format-link-${link.id}`}
      className="group relative isolate block min-[320px]:col-span-2 h-full min-h-[4.75rem] w-full touch-manipulation overflow-hidden rounded-2xl border border-dashed border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-3 text-left shadow-sm outline-none transition duration-200 [-webkit-tap-highlight-color:transparent] focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--surface-app)] active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 sm:col-span-1 sm:min-h-36 sm:p-4 [@media(hover:hover)]:hover:border-violet-400"
    >
      <img
        src={link.poster}
        alt=""
        loading="lazy"
        decoding="async"
        className="pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover opacity-20 transition-opacity duration-200 group-hover:opacity-30 group-focus-visible:opacity-30"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-br from-[color:color-mix(in_srgb,var(--surface-card-soft)_90%,transparent)] via-[color:color-mix(in_srgb,var(--surface-card-soft)_76%,transparent)] to-black/10 dark:from-slate-950/80 dark:via-slate-950/55 dark:to-black/25"
      />
      <ArrowUpRight aria-hidden="true" className="absolute right-2.5 top-2.5 z-10 h-5 w-5 text-[color:var(--text-tertiary)] sm:right-3 sm:top-3" />
      <span className="relative z-10 block pr-9 sm:pr-10">
        {link.comingSoon ? (
          <span className="mb-1 block text-[11px] font-black uppercase tracking-[0.16em] text-violet-600 dark:text-violet-300" data-testid={`g30-format-link-${link.id}-soon`}>
            {comingSoonLabel(language)}
          </span>
        ) : null}
        <span className="block text-base font-black leading-tight sm:text-lg">{title}</span>
        <span className="mt-1.5 block text-xs leading-4 text-[color:var(--text-tertiary)] sm:mt-2 sm:leading-5">{hint}</span>
      </span>
    </Link>
  )
}
