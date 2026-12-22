import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

/*
 * The "follow your teams" dialog and the page's English seed.
 *
 * The server writes into the HTML only the English namespaces its own render asked for
 * (lib/i18n/englishRuntime.ts). On the /core home the dialog is not part of that render: a home
 * prompt is granted its turn after an effect (HomePromptSlot), and effects do not run on the server.
 * So unless something the server DOES render asks for a `follows.*` key, the dialog opens with no
 * words until the full dictionary downloads.
 *
 * `renderToString` is the server render here: no effects, so the slot grants nothing.
 */

const asked: string[] = []
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({
    language: 'en',
    setLanguage: () => {},
    t: (key: string) => {
      asked.push(key)
      return key
    },
    tInterpolate: (key: string) => {
      asked.push(key)
      return key
    },
  }),
}))

import { HomePromptSlot } from '@/components/core-app/HomePromptSlot'
import { TeamFollowPrompt } from '@/components/follows/TeamFollowPrompt'

beforeEach(() => {
  asked.length = 0
})

describe('the follow prompt and the English the server sends with the page', () => {
  it('asks for a follows.* string on the server render of the home page, though the dialog is not drawn there', () => {
    const html = renderToString(
      <HomePromptSlot enabled>
        <TeamFollowPrompt eligible />
      </HomePromptSlot>,
    )
    // The control: this really is the render where the dialog is absent.
    expect(html).not.toContain('team-follow-prompt')
    expect(asked.filter((key) => key.startsWith('follows.'))).not.toEqual([])
  })

  it('asks for nothing when the viewer is not eligible, so their page carries no extra strings', () => {
    renderToString(
      <HomePromptSlot enabled>
        <TeamFollowPrompt eligible={false} />
      </HomePromptSlot>,
    )
    expect(asked).toEqual([])
  })
})
