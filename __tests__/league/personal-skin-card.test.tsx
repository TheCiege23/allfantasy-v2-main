// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/** Settings › Preferences › My skin: locked without AF Pro, saves on change, reverts a failed save. */

const h = vi.hoisted(() => ({ hasPro: true, loading: false }))

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasPro: h.hasPro, loading: h.loading }) }))

import PersonalSkinCard from '@/components/settings/PersonalSkinCard'

type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []
let getStatus = 200
let postStatus = 200
let savedSkin: string | null = null

beforeEach(() => {
  h.hasPro = true
  h.loading = false
  calls = []
  getStatus = 200
  postStatus = 200
  savedSkin = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (method === 'POST') return new Response(JSON.stringify({ ok: postStatus === 200 }), { status: postStatus })
      return new Response(JSON.stringify({ skin: savedSkin }), { status: getStatus })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const option = (name: string) => screen.getByTestId(`personal-skin-option-${name}`) as HTMLButtonElement
const posts = () => calls.filter((c) => c.method === 'POST')

describe('PersonalSkinCard', () => {
  it('with AF Pro, picking a skin saves it at once', async () => {
    render(<PersonalSkinCard />)
    await waitFor(() => expect(option('standard').getAttribute('aria-checked')).toBe('true'))
    expect(option('cyberpunk').disabled).toBe(false)
    expect(screen.queryByTestId('personal-skin-upgrade')).toBeNull()

    fireEvent.click(option('cyberpunk'))
    await waitFor(() => expect(screen.getByTestId('personal-skin-status').textContent).toBe('settings.personalSkin.saved'))
    expect(posts()).toEqual([{ url: '/api/user/personal-skin', method: 'POST', body: { skin: 'cyberpunk' } }])
    expect(option('cyberpunk').getAttribute('aria-checked')).toBe('true')
  })

  it('without AF Pro, the skin is visible but locked, with a link to the plan', async () => {
    h.hasPro = false
    render(<PersonalSkinCard />)
    await waitFor(() => expect(option('standard').getAttribute('aria-checked')).toBe('true'))
    expect(option('cyberpunk').disabled).toBe(true)
    expect(screen.getByTestId('personal-skin-upgrade').getAttribute('href')).toBe('/upgrade?plan=pro&feature=personal_skins')
    fireEvent.click(option('cyberpunk'))
    expect(posts()).toEqual([])
  })

  it('a lapsed plan can still go back to Standard', async () => {
    h.hasPro = false
    savedSkin = 'cyberpunk'
    render(<PersonalSkinCard />)
    await waitFor(() => expect(option('cyberpunk').getAttribute('aria-checked')).toBe('true'))
    expect(option('standard').disabled).toBe(false)
    fireEvent.click(option('standard'))
    await waitFor(() => expect(posts()).toEqual([{ url: '/api/user/personal-skin', method: 'POST', body: { skin: 'standard' } }]))
  })

  it('a failed save puts the choice back and says so', async () => {
    postStatus = 503
    render(<PersonalSkinCard />)
    await waitFor(() => expect(option('standard').getAttribute('aria-checked')).toBe('true'))
    fireEvent.click(option('cyberpunk'))
    await waitFor(() => expect(screen.getByTestId('personal-skin-status').textContent).toBe('settings.personalSkin.saveFailed'))
    expect(option('standard').getAttribute('aria-checked')).toBe('true')
    expect(option('cyberpunk').getAttribute('aria-checked')).toBe('false')
  })

  it('a failed load offers one retry button, and the retry works', async () => {
    getStatus = 500
    render(<PersonalSkinCard />)
    await waitFor(() => expect(screen.getByTestId('personal-skin-load-error')).toBeTruthy())
    expect(screen.queryByTestId('personal-skin-option-standard')).toBeNull()

    getStatus = 200
    fireEvent.click(screen.getByText('settings.personalSkin.retry'))
    await waitFor(() => expect(option('standard').getAttribute('aria-checked')).toBe('true'))
  })
})
