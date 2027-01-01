// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChimmyLocalTools } from '../../components/core-app/comms/ChimmyLocalTools'

const request = vi.fn()
const insert = vi.fn()
const props = { draft: 'Original draft', answer: 'The last reply', disabled: false, attached: null, onInsert: insert }

beforeEach(() => {
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('React', React)
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value(){ this.open=true }})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value(){ this.open=false; this.dispatchEvent(new Event('close')) }})
  request.mockResolvedValueOnce(Response.json({service:'AllFantasyLocal'}))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  request.mockReset()
  insert.mockReset()
})
const click = (name:string) => fireEvent.click(screen.getByRole('button',{name}))
async function connect() {
  click('Local tools')
  expect(request).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Pairing code'),{target:{value:'abc'}})
  click('Connect')
  await screen.findByText('Disconnect')
  expect(request.mock.calls[0][1].credentials).toBe('omit')
}
describe('Chimmy local tools',()=>{
  it('finds league notes and inserts only reviewed text',async()=>{
    render(<ChimmyLocalTools {...props}/>)
    await connect()
    fireEvent.change(screen.getByLabelText(/League rules/),{target:{value:'Waivers run Wednesday'}})
    request.mockResolvedValueOnce(Response.json({matches:[{source:'League notes',text:'Wednesday'}]}))
    click('Search references')
    const output=await screen.findByLabelText('Review before adding')
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({text:props.draft,notes:'Waivers run Wednesday'})
    expect(insert).not.toHaveBeenCalled()
    fireEvent.change(output,{target:{value:'Edited result'}})
    click('Add to draft')
    expect(insert).toHaveBeenCalledWith('Edited result',null)
  })
  it('marks the original attachment for removal only when adding its extracted text',async()=>{
    const file=new File(['image'],'roster.png',{type:'image/png'})
    render(<ChimmyLocalTools {...props} attached={file}/>)
    await connect()
    request.mockResolvedValueOnce(Response.json({text:'Week 12'}))
    click('Extract text')
    await screen.findByDisplayValue('Week 12')
    expect(request.mock.calls[1][1].body).toBe(file)
    expect(insert).not.toHaveBeenCalled()
    click('Add to draft')
    expect(insert).toHaveBeenCalledWith('Week 12',file)
  })
  it('keeps audio on the paired endpoint and cancels on scope change',async()=>{
    const view=render(<ChimmyLocalTools key="league1" {...props}/>)
    await connect()
    click('Voice note')
    const clip=new File(['clip'],'clip.wav',{type:'audio/wav'})
    fireEvent.change(screen.getByLabelText(/English audio/),{target:{files:[clip]}})
    request.mockImplementationOnce(()=>new Promise(()=>{}))
    click('Transcribe audio')
    const [url,opts]=request.mock.calls[1]
    expect(url).toBe('http://127.0.0.1:18148/transcribe')
    expect(opts.body).toBe(clip)
    view.rerender(<ChimmyLocalTools key="league2" {...props}/>)
    expect(opts.signal.aborted).toBe(true)
    expect(insert).not.toHaveBeenCalled()
  })
  it('reads only the selected excerpt and releases the player URL',async()=>{
    const revoke=vi.fn()
    vi.stubGlobal('URL',{createObjectURL:()=> 'blob:test',revokeObjectURL:revoke})
    render(<ChimmyLocalTools {...props}/>)
    await connect()
    click('Read aloud')
    request.mockResolvedValueOnce(new Response('WAV'))
    click('Generate audio')
    await screen.findByLabelText('Local reading')
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({text:props.answer})
    click('Disconnect')
    await waitFor(()=>expect(revoke).toHaveBeenCalledWith('blob:test'))
  })
  it('leaves the draft alone without cloud fallback if transcription fails',async()=>{
    render(<ChimmyLocalTools {...props}/>)
    await connect()
    click('Voice note')
    fireEvent.change(screen.getByLabelText(/English audio/),{target:{files:[new File(['x'],'clip.wav')]}})
    request.mockResolvedValueOnce(new Response('',{status:503}))
    click('Transcribe audio')
    await screen.findByRole('alert')
    expect(insert).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(2)
  })
})
