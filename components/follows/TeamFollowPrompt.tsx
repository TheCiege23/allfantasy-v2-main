'use client'

import { useEffect, useRef, useState } from 'react'
import { useHomePromptTurn } from '@/components/core-app/HomePromptSlot'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { dismissTeamFollowPrompt, sportLabelKey, useTeamFollows } from '@/components/follows/useTeamFollows'

/**
 * "Follow your teams" — shown once on My Team (owner's call, 2026-10-03: once for every existing
 * user, then for each new user after sign-up). Picks save as they are tapped; "Done" and "Not now"
 * both record the prompt as seen, so it never comes back. Settings › Notifications › "Teams you
 * follow" is the permanent home for the same choices.
 *
 * Whether to show it is decided on the SERVER (`shouldShowTeamFollowPrompt`, from the shell's
 * read): never seen, follows none, and follows available. This component only renders `eligible`.
 *
 * A real modal: focus lands inside, Escape means "Not now", the page does not scroll behind it.
 */

export function TeamFollowPrompt({ eligible, initialSport }: { eligible: boolean; initialSport?: string }) {
  const [open, setOpen] = useState(eligible)
  useEffect(() => setOpen(eligible), [eligible])
  /*
   * Ask for one of the dialog's strings here, where the server render reaches it.
   *
   * On the /core home the dialog itself is never drawn on the server: a prompt gets its turn only
   * after its claim registers in an effect (HomePromptSlot). The page's English seed carries the
   * namespaces the server render used and nothing else (lib/i18n/englishRuntime.ts), so `follows.*`
   * was missing from it, and the dialog opened with no title, unnamed sport tabs and blank
   * "Not now" / "Done" buttons until the full dictionary had downloaded. Seen on a signed-in phone
   * run (51127384445): the dialog mounted, nine `follows.*` keys were asked for and missed, and the
   * dictionary chunk had not arrived.
   *
   * One lookup is enough: a key the server used brings its whole namespace into the seed. Only when
   * `eligible`, so every other viewer's page stays as small as it was.
   */
  const { t } = useOptionalLanguage()
  if (eligible) t('follows.prompt.title')
  // One optional prompt at a time on the /core home (HomePromptSlot).
  const turn = useHomePromptTurn('team-follow', open)
  if (!turn) return null
  return <TeamFollowPromptDialog onClose={() => setOpen(false)} initialSport={initialSport} />
}

/*
 * The phone contract, for a dialog that covers the whole first screen of /core.
 *
 * Measured by e2e/mobile/authed-phone.spec.ts on run 51047728863, the first time that lane ran to the
 * end: the search field was 14px, and every control here was about 30px tall (12-13px text plus
 * 6-8px of padding). A field under 16px makes iOS Safari zoom in on focus and never back out; a
 * control under 44px is a missed tap, and behind this dialog a missed tap does nothing at all.
 *
 * Scoped the way GlobalModeToggle and ChimmyChatShell scope theirs: at phone widths and on any touch
 * screen. A mouse on a wide window keeps the compact sizes: the inline 14px on the field stays, and
 * the 16px is `!important` only because an inline value otherwise beats a class. Nothing inline sets
 * a minimum size, so those need no `!`.
 */
const TAP_FLOOR = 'max-[720px]:min-h-[44px] max-[720px]:min-w-[44px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px]'
const FIELD_FLOOR = 'max-[720px]:min-h-[44px] max-[720px]:!text-[16px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:!text-[16px]'

function TeamFollowPromptDialog({ onClose, initialSport }: { onClose: () => void; initialSport?: string }) {
  const { t, tInterpolate } = useOptionalLanguage()
  // Chosen on the server from the account's leagues: College Football for college fans, else NFL.
  const tf = useTeamFollows(initialSport || 'NFL')
  const [query, setQuery] = useState('')
  const panelRef = useRef<HTMLDivElement>(null)

  const close = () => {
    dismissTeamFollowPrompt()
    onClose()
  }

  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('button, input')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
    // `close` is stable enough for a mount-only effect; re-binding per render would refocus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Follows unavailable on this server (no table yet): nothing to offer, so do not interrupt. Closed
  // from an effect — calling the parent's setter during render is a React error.
  useEffect(() => {
    if (tf.available === false) onClose()
  }, [tf.available, onClose])
  if (tf.available === false) return null

  const q = query.trim().toLowerCase()
  const shown = (tf.teams ?? []).filter((team) => !q || team.name.toLowerCase().includes(q) || team.abbr.toLowerCase() === q)
  const count = tf.follows?.length ?? 0

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="af-team-follow-title"
      data-testid="team-follow-prompt"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        background: 'rgba(0,0,0,0.6)',
      }}
    >
      <div
        ref={panelRef}
        style={{
          width: '100%',
          maxWidth: 520,
          maxHeight: 'min(640px, calc(100vh - 32px))',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          padding: 20,
          borderRadius: 16,
          border: '1px solid var(--line2, rgba(255,255,255,0.12))',
          background: 'var(--surface, #0f1720)',
          color: 'var(--text, #fff)',
        }}
      >
        {/*
          Everything above the footer scrolls as one when it cannot all fit, so "Not now" and "Done" stay
          on screen. Measured 2026-12-22 on run 51127384445, at 320x568 with the 44px controls: the
          title, the rows of sport tabs, the field and the list's 120px floor add up to more than the
          panel, and the footer was pushed out of it and off the bottom of the screen, behind a page
          that does not scroll. Where everything fits, nothing here scrolls and the list keeps its own
          scroll, exactly as before. The 4px of padding, taken back by the margin, is room for a
          focus ring, which a scrolling box clips at its edge.
        */}
        <div
          data-testid="team-follow-body"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            padding: 4,
            margin: -4,
          }}
        >
          <div>
            <h2 id="af-team-follow-title" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
              {t('follows.prompt.title')}
            </h2>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text2, #b6c2cf)' }}>{t('follows.prompt.body')}</p>
          </div>

          <div role="tablist" aria-label={t('follows.prompt.sportsAria')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(tf.sports.length ? tf.sports : ['NFL']).map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={tf.sport === s}
                onClick={() => {
                  tf.setSport(s)
                  setQuery('')
                }}
                data-testid={`team-follow-sport-${s}`}
                className={TAP_FLOOR}
                style={{
                  padding: '6px 10px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  border: '1px solid var(--line2, rgba(255,255,255,0.12))',
                  background: tf.sport === s ? 'var(--accent-soft, rgba(34,211,238,0.15))' : 'transparent',
                  color: tf.sport === s ? 'var(--accent, #22d3ee)' : 'var(--text2, #b6c2cf)',
                }}
              >
                {t(sportLabelKey(s))}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('follows.prompt.search')}
            aria-label={t('follows.prompt.search')}
            data-testid="team-follow-search"
            className={FIELD_FLOOR}
            style={{
              padding: '8px 10px',
              borderRadius: 10,
              fontSize: 14,
              border: '1px solid var(--line2, rgba(255,255,255,0.12))',
              background: 'var(--chip, rgba(255,255,255,0.04))',
              color: 'var(--text, #fff)',
            }}
          />

          <div style={{ overflowY: 'auto', minHeight: 120, display: 'flex', flexWrap: 'wrap', gap: 6, alignContent: 'flex-start' }}>
            {tf.loadError ? (
              <p role="alert" style={{ fontSize: 13, color: 'var(--text2, #b6c2cf)' }}>
                {t('follows.prompt.loadError')}
              </p>
            ) : tf.teams === null ? (
              <p style={{ fontSize: 13, color: 'var(--text2, #b6c2cf)' }}>{t('follows.prompt.loading')}</p>
            ) : (
              shown.map((team) => {
                const on = tf.isFollowing(tf.sport, team.abbr)
                return (
                  <button
                    key={team.abbr}
                    type="button"
                    aria-pressed={on}
                    onClick={() => void tf.toggle(tf.sport, team)}
                    data-testid={`team-follow-${tf.sport}-${team.abbr}`}
                    className={TAP_FLOOR}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 10,
                      fontSize: 13,
                      border: `1px solid ${on ? 'var(--accent, #22d3ee)' : 'var(--line2, rgba(255,255,255,0.12))'}`,
                      background: on ? 'var(--accent-soft, rgba(34,211,238,0.15))' : 'transparent',
                      color: 'var(--text, #fff)',
                    }}
                  >
                    {on ? '★ ' : ''}
                    {team.name}
                  </button>
                )
              })
            )}
          </div>
        </div>

        {tf.saveError ? (
          <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--bad, #fb7185)' }}>
            {tf.saveError === 'save' ? t('follows.prompt.saveError') : tf.saveError}
          </p>
        ) : null}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: 'var(--text2, #b6c2cf)' }} data-testid="team-follow-count">
            {tInterpolate('follows.prompt.count', { count: String(count) })}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={close}
              data-testid="team-follow-not-now"
              className={TAP_FLOOR}
              style={{ padding: '8px 12px', borderRadius: 10, fontSize: 13, background: 'transparent', color: 'var(--text2, #b6c2cf)', border: '1px solid var(--line2, rgba(255,255,255,0.12))' }}
            >
              {t('follows.prompt.notNow')}
            </button>
            <button
              type="button"
              onClick={close}
              data-testid="team-follow-done"
              className={TAP_FLOOR}
              style={{ padding: '8px 14px', borderRadius: 10, fontSize: 13, fontWeight: 700, background: 'var(--accent, #22d3ee)', color: 'var(--accent-ink, #06202a)', border: 'none' }}
            >
              {t('follows.prompt.done')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
