'use client'

import { Fragment } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { legacyImportPanelMessages } from '@/lib/core-app/messages/legacyImportPanel'
import type { LegacyProviderId } from './types'

const MARKS: Record<string, string> = { '**': 'font-semibold text-white', '~': 'text-white/90' }

/** A help sentence with its marks drawn: `**name**`, `~highlight~` and an example in backticks. */
function Marked({ text, strong = MARKS['**'] }: { text: string; strong?: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|~[^~]+~|`[^`]+`)/).map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>
        if (part.startsWith('`'))
          return (
            <code key={i} className="rounded bg-white/10 px-1 py-0.5 text-[11px]">
              {part.slice(1, -1)}
            </code>
          )
        const bold = part.startsWith('**')
        return (
          <span key={i} className={bold ? strong : MARKS['~']}>
            {bold ? part.slice(2, -2) : part.slice(1, -1)}
          </span>
        )
      })}
    </>
  )
}

/** Platforms whose full import lives on the Import page, so their help says so. */
const ON_IMPORT_PAGE: ReadonlySet<string> = new Set(['espn', 'yahoo', 'mfl', 'fantrax'])
const KNOWN: ReadonlySet<string> = new Set(['sleeper', 'fleaflicker', ...ON_IMPORT_PAGE])

/** Popover copy for the rankings import form: what to enter, and where the full import lives. */
export function LegacyProviderImportHelp({ providerId }: { providerId: LegacyProviderId }) {
  const m = useMessages(legacyImportPanelMessages)
  if (!KNOWN.has(providerId)) return <p className="text-[11px] text-white/70">{m.help_none}</p>
  return (
    <div className="space-y-2 text-[11px] leading-snug text-white/80">
      <p>
        <Marked text={m[`help_${providerId}`]} />
      </p>
      <p className="text-white/55">{m[`help_${providerId}2`]}</p>
      {ON_IMPORT_PAGE.has(providerId) ? (
        <p className="mt-2 text-[11px] leading-snug text-white/55">
          <Marked text={m.help_common} strong="font-semibold text-cyan-200/90" />
        </p>
      ) : null}
    </div>
  )
}
