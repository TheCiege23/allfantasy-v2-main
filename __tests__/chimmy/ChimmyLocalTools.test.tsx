// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChimmyLocalTools } from '../../components/core-app/comms/ChimmyLocalTools'

const request = vi.fn()
const insert = vi.fn()
const props = { draft: 'When do waivers clear?', answer: 'The last reply', disabled: false, attached: null, onInsert: insert }
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
function check(action: string) {
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith('/api/chimmy/tools', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', headers: expect.objectContaining({ 'x-chimmy-tool': action }),
  }))
  return request.mock.calls[0][1]
}

beforeEach(() => {
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('React', React)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false } })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  request.mockReset()
  insert.mockReset()
})

describe('Chimmy on demand', () => {
  it('does nothing on load, searches the question on selection and only inserts reviewed text', async () => {
    request.mockResolvedValue(Response.json({ text: 'Wednesday' }))
    render(<ChimmyLocalTools {...props} />)
    expect(request).not.toHaveBeenCalled()
    expect(screen.queryByText(/pair|connect/i)).toBeNull()
    expect(document.querySelector('input[type="file"]')).toBeNull()
    click('Find rules')
    const review = await screen.findByLabelText('Review before adding')
    const body = JSON.parse(check('search').body)
    expect(body.text).toBe(props.draft)
    expect(body.rules.join(' ')).toMatch(/waiver/i)
    expect(insert).not.toHaveBeenCalled()
    fireEvent.change(review, { target: { value: 'Wednesday at noon' } })
    click('Add to draft')
    expect(insert).toHaveBeenCalledWith('Wednesday at noon', null)
  })

  it('can search only the pasted rules', async () => {
    request.mockResolvedValue(Response.json({ text: 'Friday' }))
    render(<ChimmyLocalTools {...props} draft="" />)
    click('Find rules')
    expect(request).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('What rule are you looking for?'), { target: { value: 'When?' } })
    fireEvent.change(screen.getByPlaceholderText(/Paste up to/), { target: { value: 'Friday\nNoon' } })
    fireEvent.submit(screen.getByLabelText('What rule are you looking for?').closest('form')!)
    await screen.findByDisplayValue('Friday')
    expect(JSON.parse(check('search').body).rules).toEqual(['Friday', 'Noon'])
  })

  it('starts recording, stops the mic and transcribes automatically', async () => {
    const stop = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } })
    vi.stubGlobal('MediaRecorder', class {
      state = 'inactive'
      ondataavailable = vi.fn()
      onstop = vi.fn()
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        this.ondataavailable({ data: new Blob(['speech'], { type: 'audio/webm' }) })
        this.onstop()
      }
    })
    request.mockResolvedValue(Response.json({ text: 'Hello' }))
    render(<ChimmyLocalTools {...props} />)
    click('Voice note')
    fireEvent.click(await screen.findByText('Stop and transcribe'))
    await screen.findByDisplayValue('Hello')
    expect(stop).toHaveBeenCalledOnce()
    expect(check('transcribe').body.type).toBe('audio/webm')
    expect(insert).not.toHaveBeenCalled()
  })

  it('accepts a recording when access is denied and rejects empty files', async () => {
    request.mockResolvedValue(Response.json({ text: 'My team' }))
    render(<ChimmyLocalTools {...props} />)
    click('Voice note')
    const upload = await screen.findByLabelText('Choose a recording')
    fireEvent.change(upload, { target: { files: [new File([], 'empty')] } })
    expect(request).not.toHaveBeenCalled()
    fireEvent.change(upload, { target: { files: [new File(['voice'], 'v.mp3', { type: 'audio/mpeg' })] } })
    await screen.findByDisplayValue('My team')
    check('transcribe')
  })

  it('reads the attached roster only on tap and replaces it only on approval', async () => {
    const file = new File(['shot'], 'pic.png', { type: 'image/png' })
    request.mockResolvedValue(Response.json({ text: 'QB' }))
    render(<ChimmyLocalTools {...props} attached={file} />)
    click('Scan roster')
    await screen.findByDisplayValue('QB')
    expect(check('ocr').body).toBe(file)
    expect(insert).not.toHaveBeenCalled()
    click('Add to draft')
    expect(insert).toHaveBeenCalledWith('QB', file)
  })

  it('scans on file selection and cancels if the scope unmounts', () => {
    request.mockImplementation(() => new Promise(() => {}))
    const view = render(<ChimmyLocalTools {...props} />)
    click('Scan roster')
    expect(request).not.toHaveBeenCalled()
    const file = new File(['shot'], 'pic.png', { type: 'image/png' })
    fireEvent.change(screen.getByLabelText('Choose a roster image'), { target: { files: [file] } })
    const { signal } = check('ocr')
    view.unmount()
    expect(signal.aborted).toBe(true)
    expect(insert).not.toHaveBeenCalled()
  })

  it('requests just the latest reply on tap and respects usage limits', async () => {
    request.mockResolvedValue(new Response(null, { status: 429 }))
    const speak = vi.fn()
    vi.stubGlobal('speechSynthesis', { speak })
    render(<ChimmyLocalTools {...props} />)
    click('Read aloud')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('limit'))
    expect(JSON.parse(check('speak').body)).toEqual({ text: props.answer })
    expect(speak).not.toHaveBeenCalled()
  })

  it('uses the selected language and disables the tools while chat is busy', () => {
    render(<ChimmyLocalTools {...props} language="es" disabled />)
    click('Nota de voz')
    expect(screen.getByText('Leer en voz alta')).toBeTruthy()
    expect(request).not.toHaveBeenCalled()
  })
})
