import '@/components/core-app/af-core-lock.css'

import type { ReactNode } from 'react'
import { messagesFor } from '@/lib/i18n/messages'
import { coreDepthExampleMessages } from '@/lib/core-app/messages/coreDepthLock'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import { coreDepthLockCopy, depthLabelText } from '@/lib/core-app/coreDepthLockCopy'
import { CoreDepthLockCta } from '@/components/core-app/CoreDepthLockCta'

/*
 * The two faces of the /core depth paywall (lib/core-app/coreDepthAccess.ts).
 *
 *   <CoreDepthGate access={…} what="Trade windows"> …depth… </CoreDepthGate>
 *
 * renders the children when the viewer may see them, and the lock card otherwise. Before
 * launch it also marks the children "Free until Oct 15" for a viewer without the plan — the
 * people who will lose it get told, plan holders do not.
 *
 * Spanish (2026-10-06): the words come from lib/core-app/coreDepthLockCopy.ts in the language the
 * caller passes as `lang` — a prop, not the client provider, because CommissionerHub draws the lock
 * from a server component that resolves the language itself. The caller hands `what` over in the same
 * language (`lockSubjectText`); no `lang` reads English, byte for byte as before. Only the WORDS
 * follow the language: the gate, the depth, the plan and the upgrade link do not read it.
 *
 * ⚠ THE LOCK IS NOT THE GATE. The server loader must not have loaded the locked data in the
 * first place; this only decides what the screen draws. A screen that hides data it was sent
 * is a client-only gate, which is what the 2026-09-24 audit found everywhere.
 */

function LockIcon() {
  return (
    <svg className="af-core-lock-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/*
 * ⚠ TWO WORDINGS (globals.css: data-ios-purchase / data-ios-purchase-alt).
 * On the web, and in an iOS build that sells through Apple, the lock names the plan and invites an
 * upgrade. In an iOS build without the StoreKit bridge nothing is sold (App Store 3.1.1), and
 * "Upgrade to see the rest" beside a hidden button is still a call to buy somewhere else —
 * steering, which 3.1.3 forbids. So that build says only what is true there: this part is not
 * included with the account. An account that already has the plan never sees a lock.
 */
/*
 * A BLURRED GLIMPSE OF WHAT IS LOCKED (owner, 2026-12-19): "Initially users didn't know what they were paying
 * for so I wanted the visuals to kind of blur out the subscription stuff and if clicked, bring the user to the
 * subscription page and say things like 'only available with a subscription'."
 *
 * 🛑 DECORATIVE ONLY. The rows are fixed sample shapes and numbers, never the hidden tool or its data — the
 * server never loaded that data for a locked viewer (see "THE LOCK IS NOT THE GATE" above), and a preview must
 * not become the place it leaks. The whole preview is a second link to the same upgrade as the button, so a
 * tap on the blur goes where the owner said it should. It carries `data-ios-purchase` through
 * CoreDepthLockCta, so an iOS build that sells nothing hides it with the button.
 */
const SAMPLE_VALUES: Record<CoreDepthAccess['depth'], readonly [string, string, string]> = {
  player_depth: ['+4.2', '91', '12/16'],
  trade_depth: ['+18.4', 'A−', '62%'],
  decision_history: ['B+', 'A', 'C+'],
  commissioner_depth: ['3', 'Wk 15', '92%'],
  competitive_edge: ['7', '64%', '2.1'],
  af_intelligence: ['21.6', '14.2', '9.8'],
  trade_finder: ['A', '+11.0', '4'],
}

function LockPreview({ access, lang, source, example }: { access: CoreDepthAccess; lang?: string; source: string; example?: string }) {
  const values = SAMPLE_VALUES[access.depth]
  if (!values) return null
  const copy = messagesFor(coreDepthExampleMessages, lang?.slice(0, 2).toLowerCase())
  const title = example ?? copy[access.depth]
  return (
    <CoreDepthLockCta
      href={withLockDepth(access.upgradePath, access.depth)}
      source={source}
      requiredPlan={access.planName}
      className="af-lock-example"
      testId="core-lock-preview"
      trackView={false}
      ariaLabel={`${title}: ${copy.onlyWithSubscription}`}
    >
      <span className="af-lock-example-head" aria-hidden="true">
        <span>{copy.label}</span>
        <b>{title}</b>
      </span>
      <span className="af-lock-example-mock" aria-hidden="true">
        {values.map((value, i) => (
          <span className="af-lock-example-row" key={i}>
            <i />
            <i />
            <em>{value}</em>
          </span>
        ))}
      </span>
      <span className="af-lock-example-pill" aria-hidden="true">
        <LockIcon />
        {copy.onlyWithSubscription}
      </span>
    </CoreDepthLockCta>
  )
}

/**
 * `lock=<depth>` on the upgrade link, so the upgrade page can say WHICH feature is only available with a
 * subscription (`resolveLockArrival`, lib/monetization/lockedFeature.ts). `from=` names the lock that SOLD
 * the plan and its values are per surface (`lock_trade_breakdown`, `lock_af_projections_matchup`…); the depth
 * is the stable name of what is behind it.
 */
export function withLockDepth(path: string, depth: CoreDepthAccess['depth']): string {
  if (typeof path !== 'string' || !path.startsWith('/')) return path
  const [base, hash] = path.split('#', 2)
  const [pathname, query = ''] = base!.split('?', 2)
  const params = new URLSearchParams(query)
  if (!params.has('lock')) params.set('lock', depth)
  return `${pathname}?${params.toString()}${hash ? `#${hash}` : ''}`
}

export function CoreDepthLock({
  access, what, lang, benefit, source, children, showExample = true, example,
}: {
  access: CoreDepthAccess
  what?: string
  lang?: string
  benefit?: string
  /** The blurred preview (`LockPreview`). On for every lock since 2026-12-19; false only where there is no room. */
  showExample?: boolean
  /**
   * What the preview is called, for a lock that sells one part of its depth. `player_depth` is named "Trade
   * history", which is the wrong picture beside "Who to start in each league".
   */
  example?: string
  source?: string
  children?: ReactNode
}) {
  const c = coreDepthLockCopy(lang)
  const subject = what ?? depthLabelText(access.depth, access.label, lang)
  return (
    <section className="af-core-lock" data-testid={`core-lock-${access.depth}`} aria-label={`${subject} — ${access.planName}`}>
      <p className="af-core-lock-head">
        <LockIcon />
        <span data-ios-purchase>{c.head(subject, access.planName)}</span>
        <span data-ios-purchase-alt>{c.headAlt(subject)}</span>
      </p>
      {showExample && !access.unlocked && <LockPreview access={access} lang={lang} source={source ?? `lock_${access.depth}`} example={example} />}
      <p className="af-core-lock-body">
        <span data-ios-purchase>{benefit ?? c.body}</span>
        <span data-ios-purchase-alt>{c.bodyAlt}</span>
      </p>
      {/* The /upgrade href is hidden in a non-IAP app build by the link rule already; marked too,
          in case the plan's path ever stops starting with /upgrade. */}
      {/* `from=lock_<depth>` (2026-11-15) is how a purchase is traced back to the lock that sold it —
          lib/monetization/upgradeEntrySource.ts. */}
      {/* …and `back=<this page>` (2026-11-17) is where the success panel returns them — lib/monetization/lockReturn.ts. */}
      <CoreDepthLockCta href={withLockDepth(access.upgradePath, access.depth)} source={source ?? `lock_${access.depth}`} requiredPlan={access.planName} offerTrial lang={lang} testId="core-lock-cta">
        {c.cta(access.planName)}
      </CoreDepthLockCta>
      {children}
    </section>
  )
}

export function FreeUntilNote({ access, lang }: { access: CoreDepthAccess; lang?: string }) {
  if (!access.preLaunchFree) return null
  return (
    // Hidden in an iOS build that sells nothing: "then AF Pro" announces a plan it cannot sell
    // (3.1.3). An IAP build sells AF Pro through Apple, so it shows the note.
    <span className="af-core-free-until" data-testid={`core-free-until-${access.depth}`} data-ios-purchase>
      {coreDepthLockCopy(lang).freeUntil(access.startsAt, access.planName)}
    </span>
  )
}

export function CoreDepthGate({
  access,
  what,
  lang,
  children,
  showFreeUntil = true,
}: {
  access: CoreDepthAccess | null | undefined
  what?: string
  /** The reader's language, for the lock's and the note's words only. */
  lang?: string
  children: ReactNode
  /** Set false where several gated blocks sit together and one note is enough. */
  showFreeUntil?: boolean
}) {
  // No access object means the loader ran without the paywall (tests, a surface not wired
  // yet): render as before rather than lock something by accident.
  if (!access) return <>{children}</>
  if (!access.unlocked) return <CoreDepthLock access={access} what={what} lang={lang} />
  return (
    <>
      {showFreeUntil ? <FreeUntilNote access={access} lang={lang} /> : null}
      {children}
    </>
  )
}
