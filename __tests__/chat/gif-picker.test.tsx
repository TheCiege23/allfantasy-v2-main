import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GifPicker } from '@/app/dashboard/components/chat/GifPicker'

const cheer = {
  id: '1',
  giphyId: '1',
  url: 'https://media.giphy.com/media/1/giphy.gif',
  previewUrl: 'https://media.giphy.com/media/1/200.gif',
  title: 'Touchdown cheer',
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('GIF picker', () => {
  it('keeps a failed response distinct from zero results and offers a retry', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ gifs: [], error: 'busy' }, 429))
      .mockResolvedValueOnce(json({ gifs: [cheer], total: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const onSelect = vi.fn()
    render(<GifPicker onClose={vi.fn()} onSelect={onSelect} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many GIF searches')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(await screen.findByRole('button', { name: cheer.title }))
    expect(onSelect).toHaveBeenCalledWith(cheer)
  })

  it('starts at the first page when returning to a previously expanded category', async () => {
    const fetchMock = vi.fn((input: string) => {
      const q = new URL(input, 'https://allfantasy.test').searchParams
      const category = q.get('category') ?? 'all'
      const offset = Number(q.get('offset'))
      const count = category === 'all' ? 24 : 1
      const gifs = Array.from({ length: count }, (_, i) => {
        const id = category + '-' + (offset + i)
        return { ...cheer, id, giphyId: id, title: id }
      })
      return Promise.resolve(json({ gifs, total: category === 'all' ? 48 : 1 }))
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<GifPicker onClose={vi.fn()} onSelect={vi.fn()} />)
    await screen.findByRole('button', { name: 'all-0', exact: true })
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByRole('button', { name: 'all-24', exact: true })
    fireEvent.click(screen.getByRole('button', { name: 'Sports' }))
    await screen.findByRole('button', { name: 'sports-0', exact: true })
    fireEvent.click(screen.getByRole('button', { name: 'All', exact: true }))
    expect(await screen.findByRole('button', { name: 'all-0', exact: true })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'all-24', exact: true })).toBeNull()
  })

  it('does not append the same live batch, and ignores a response from a replaced search', async () => {
    let finishOld!: (response: Response) => void
    const old = new Promise<Response>(resolve => { finishOld = resolve })
    const fetchMock = vi.fn((input: string) => {
      const q = new URL(input, 'https://allfantasy.test').searchParams.get('q')
      if (q === 'old') return old
      if (q === 'new') {
        return Promise.resolve(json({ provider: 'giphy', source: 'giphy', gifs: Array.from({ length: 24 }, (_, index) => ({
          ...cheer, id: String(index), title: 'New GIF ' + index,
        })) }))
      }
      return Promise.resolve(json({ gifs: [], total: 0 }))
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<GifPicker onClose={vi.fn()} onSelect={vi.fn()} />)

    const search = screen.getByRole('textbox', { name: 'Find GIFs' })
    fireEvent.change(search, { target: { value: 'old' } })
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.includes('q=old'))).toBe(true))
    fireEvent.change(search, { target: { value: 'new' } })
    expect(await screen.findByRole('button', { name: 'New GIF 0' })).toBeInTheDocument()
    await act(async () => finishOld(json({ gifs: [{ ...cheer, title: 'Outdated result' }] })))
    expect(screen.queryByRole('button', { name: 'Outdated result' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })
})
