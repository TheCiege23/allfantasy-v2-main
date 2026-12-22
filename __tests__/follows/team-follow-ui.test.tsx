import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * The "follow your teams" prompt (My Team, once) and Settings › Notifications › "Teams you follow".
 * Both run on useTeamFollows over /api/user/team-follows.
 */

import { TeamFollowPrompt } from '@/components/follows/TeamFollowPrompt'
import TeamFollowsSettingsCard from '@/components/settings/TeamFollowsSettingsCard'

type Follow = { sport: string; teamAbbr: string; teamName: string }
let follows: Follow[] | null
let posts: Array<Record<string, unknown>>
let postStatus: number

beforeEach(() => {
  follows = []
  posts = []
  postStatus = 200
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)))
        return new Response(JSON.stringify(postStatus === 200 ? { ok: true } : { error: 'You can follow up to 30 teams.' }), {
          status: postStatus,
        })
      }
      const sport = new URL(url, 'https://x.test').searchParams.get('sport')
      const teams =
        sport === 'NBA'
          ? [{ abbr: 'BOS', name: 'Boston Celtics' }]
          : sport === 'NCAAF'
            ? [{ abbr: 'ALA', name: 'Alabama' }]
            : [
              { abbr: 'CHI', name: 'Chicago Bears' },
              { abbr: 'GB', name: 'Green Bay Packers' },
            ]
      return new Response(JSON.stringify({ sports: ['NFL', 'NBA', 'NCAAF'], max: 30, teams, follows }))
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.body.style.overflow = ''
})

describe('the My Team prompt', () => {
  it('renders nothing when not eligible', () => {
    render(<TeamFollowPrompt eligible={false} />)
    expect(screen.queryByTestId('team-follow-prompt')).toBeNull()
  })

  it('tapping a team follows it at once; switching sport shows that sport\'s teams', async () => {
    render(<TeamFollowPrompt eligible />)
    fireEvent.click(await screen.findByTestId('team-follow-NFL-GB'))
    await waitFor(() => expect(posts).toContainEqual({ action: 'follow', sport: 'NFL', teamAbbr: 'GB' }))
    expect(screen.getByTestId('team-follow-NFL-GB').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('team-follow-count').textContent).toMatch(/1/)
    fireEvent.click(screen.getByTestId('team-follow-sport-NBA'))
    expect(await screen.findByTestId('team-follow-NBA-BOS')).toBeTruthy()
  })

  it('opens on the sport the server chose — College Football for a college fan', async () => {
    render(<TeamFollowPrompt eligible initialSport="NCAAF" />)
    expect(await screen.findByTestId('team-follow-NCAAF-ALA')).toBeTruthy()
    const first = String((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])
    expect(new URL(first, 'https://x.test').searchParams.get('sport')).toBe('NCAAF')
    expect(screen.queryByTestId('team-follow-NFL-GB')).toBeNull()
  })

  it('"Done", "Not now" and Escape all record it as seen and close it', async () => {
    for (const close of [
      () => fireEvent.click(screen.getByTestId('team-follow-done')),
      () => fireEvent.click(screen.getByTestId('team-follow-not-now')),
      () => fireEvent.keyDown(document, { key: 'Escape' }),
    ]) {
      posts = []
      render(<TeamFollowPrompt eligible />)
      await screen.findByTestId('team-follow-NFL-GB')
      close()
      await waitFor(() => expect(screen.queryByTestId('team-follow-prompt')).toBeNull())
      expect(posts).toContainEqual({ action: 'dismissPrompt' })
      cleanup()
    }
  })

  it('a refused save reverts the team and says why', async () => {
    postStatus = 409
    render(<TeamFollowPrompt eligible />)
    fireEvent.click(await screen.findByTestId('team-follow-NFL-GB'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/up to 30 teams/)
    expect(screen.getByTestId('team-follow-NFL-GB').getAttribute('aria-pressed')).toBe('false')
  })

  it('every control carries the phone and touch 44px floor, and the search field the 16px one', async () => {
    /*
     * jsdom applies no media queries, so this cannot measure a pixel; the phone lane does that
     * (e2e/mobile/authed-phone.spec.ts). What it pins is that no control in the dialog is left out,
     * and that the field's 16px is !important: the inline 14px beside it would beat a plain class.
     */
    render(<TeamFollowPrompt eligible />)
    await screen.findByTestId('team-follow-NFL-GB')
    const dialog = screen.getByTestId('team-follow-prompt')
    const buttons = Array.from(dialog.querySelectorAll('button'))
    expect(buttons.length).toBeGreaterThanOrEqual(7) // 3 sports, 2 teams, Not now, Done
    for (const button of buttons) {
      for (const cls of ['max-[720px]:min-h-[44px]', 'max-[720px]:min-w-[44px]', '[@media(pointer:coarse)]:min-h-[44px]', '[@media(pointer:coarse)]:min-w-[44px]']) {
        expect(button.className.split(' '), `${button.getAttribute('data-testid')} is missing ${cls}`).toContain(cls)
      }
    }
    const field = screen.getByTestId('team-follow-search')
    expect(field.className.split(' ')).toEqual(expect.arrayContaining(['max-[720px]:!text-[16px]', '[@media(pointer:coarse)]:!text-[16px]', 'max-[720px]:min-h-[44px]', '[@media(pointer:coarse)]:min-h-[44px]']))
  })

  it('keeps "Not now" and "Done" outside the part that scrolls, so a short screen cannot push them away', async () => {
    /*
     * jsdom lays nothing out, so this pins the structure the phone pictures measure: the title, the sport
     * tabs, the search field and the team list share one scrolling body, and the footer comes after it.
     * With the 44px controls and no such body, a 320x568 phone lost both buttons off the bottom.
     */
    render(<TeamFollowPrompt eligible />)
    await screen.findByTestId('team-follow-NFL-GB')
    const body = screen.getByTestId('team-follow-body')
    expect(body.style.overflowY).toBe('auto')
    expect(body.style.minHeight).toMatch(/^0(px)?$/)
    expect(body.contains(document.getElementById('af-team-follow-title'))).toBe(true)
    for (const id of ['team-follow-sport-NFL', 'team-follow-search', 'team-follow-NFL-GB']) {
      expect(body.contains(screen.getByTestId(id)), `${id} should scroll with the body`).toBe(true)
    }
    for (const id of ['team-follow-count', 'team-follow-not-now', 'team-follow-done']) {
      const control = screen.getByTestId(id)
      expect(body.contains(control), `${id} must stay outside the scrolling body`).toBe(false)
      expect(body.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING, `${id} should come after the body`).toBeTruthy()
    }
  })

  it('closes itself when follows are unavailable on the server (no table yet)', async () => {
    follows = null
    render(<TeamFollowPrompt eligible />)
    await waitFor(() => expect(screen.queryByTestId('team-follow-prompt')).toBeNull())
  })
})

describe('Settings › Teams you follow', () => {
  it('lists follows by sport and removes one', async () => {
    follows = [{ sport: 'NFL', teamAbbr: 'GB', teamName: 'Green Bay Packers' }]
    render(<TeamFollowsSettingsCard />)
    expect((await screen.findByTestId('team-follows-list')).textContent).toMatch(/Green Bay Packers/)
    fireEvent.click(screen.getByTestId('team-follows-remove-NFL-GB'))
    await waitFor(() => expect(posts).toContainEqual({ action: 'unfollow', sport: 'NFL', teamAbbr: 'GB' }))
    expect(await screen.findByTestId('team-follows-empty')).toBeTruthy()
  })

  it('"Add teams" opens the picker and follows from it', async () => {
    render(<TeamFollowsSettingsCard />)
    fireEvent.click(await screen.findByTestId('team-follows-add'))
    fireEvent.click(await screen.findByTestId('team-follows-pick-NFL-CHI'))
    await waitFor(() => expect(posts).toContainEqual({ action: 'follow', sport: 'NFL', teamAbbr: 'CHI' }))
  })

  it('is hidden entirely when follows are unavailable — never "you follow none"', async () => {
    follows = null
    const { container } = render(<TeamFollowsSettingsCard />)
    await waitFor(() => expect(container.querySelector('[data-testid="settings-team-follows"]')).toBeNull())
  })
})
