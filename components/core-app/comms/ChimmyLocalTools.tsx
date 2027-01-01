'use client'

import { useEffect, useRef, useState } from 'react'
import styles from './ChimmyLocalTools.module.css'

const tools = {
  search: ['Find rules', 'MiniLM', 'Search references'],
  transcribe: ['Voice note', 'Whisper', 'Transcribe audio'],
  ocr: ['Roster image', 'PaddleOCR', 'Extract text'],
  speak: ['Read aloud', 'Kokoro', 'Generate audio'],
} as const
type Tool = keyof typeof tools
type Props = {
  draft: string
  answer: string
  attached: File | null
  disabled: boolean
  onInsert: (text: string, replace: File | null) => void
}

async function request(path: Tool | 'health', code: string, signal: AbortSignal, body?: BodyInit) {
  const response = await fetch('http://127.0.0.1:18148/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + code },
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal, body,
  })
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: 'Check your code or reconnect with the current one.',
      409: 'A local model is busy. Try again in a moment.',
      503: 'Check the local service and available memory, then retry.',
    }
    throw Error(messages[response.status] || 'The local tool could not process this input. Try a different file or shorter text.')
  }
  return response
}

export function ChimmyLocalTools({ draft, answer, attached, disabled, onInsert }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [code, setCode] = useState('')
  const [paired, setPaired] = useState(false)
  const [tool, setTool] = useState<Tool>('search')
  const [query, setQuery] = useState('')
  const [notes, setNotes] = useState('')
  const [speech, setSpeech] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState('')
  const [audio, setAudio] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio) }, [audio])

  function clearOutput() {
    setResult('')
    setAudio('')
    setError('')
    setNotice('')
  }
  function reset() {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
    clearOutput()
    setFile(null)
    setNotes('')
    setQuery('')
    setSpeech('')
    if (!paired) setCode('')
  }
  function select(next: Tool) {
    reset()
    setTool(next)
    setFile(next === 'ocr' ? attached : null)
    setQuery(draft.slice(0, 1000))
    setSpeech((answer || draft).slice(0, 300))
  }
  const upload = tool === 'ocr' || tool === 'transcribe'
  async function run() {
    if (pending.current) return
    clearOutput()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    const timer = window.setTimeout(() => controller.abort(), paired ? 730000 : 15000)
    try {
      if (!paired) {
        const health = await request('health', code.trim(), controller.signal)
        if ((await health.json()).service !== 'AllFantasyLocal') throw Error('Check the local service.')
        if (!controller.signal.aborted) setPaired(true)
        return
      }
      if (upload && (!file || !file.size || file.size > 12 * 1024 * 1024)) throw Error('Choose a non-empty file up to 12 MB.')
      if (tool === 'ocr' && !/^image\/(png|jpeg|webp)$/.test(file?.type || '')) throw Error('Use a PNG, JPEG or WebP image.')
      const text = (tool === 'speak' ? speech : query).trim()
      if (!upload && !text) throw Error('Enter some text first.')
      const body = upload ? file! : JSON.stringify(tool === 'search' ? { text, notes } : { text })
      const response = await request(tool, code.trim(), controller.signal, body)
      if (tool === 'speak') {
        const blob = await response.blob()
        if (!controller.signal.aborted) setAudio(URL.createObjectURL(blob))
      } else {
        const data = await response.json()
        if (controller.signal.aborted) return
        const output = tool === 'search'
          ? data.matches.map((m: { source: string; text: string }) => m.source + '\n' + m.text).join('\n\n')
          : data.text
        if (!output?.trim()) throw Error('No text found. Try a clearer file or a different query.')
        if (data.truncated) setNotice('Only the first 100 image regions were read.')
        setResult(output.trim())
      }
    } catch (e) {
      if (pending.current === controller) setError(controller.signal.aborted ? 'Request timed out. Try again.' :
        e instanceof TypeError ? 'Start AllFantasy-Chimmy.cmd on this PC and allow local network access if prompted.' :
        e instanceof Error ? e.message : 'Local tools unavailable.')
    } finally {
      window.clearTimeout(timer)
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" disabled={disabled}
      onClick={() => { select(attached ? 'ocr' : 'search'); dialog.current?.showModal() }}>Local tools</button>
    <dialog className={styles.panel + " ph-no-capture ph-mask"} ref={dialog} aria-label="Chimmy local tools" onClose={reset}>
      <div className={styles.row}><strong>Chimmy · Local tools</strong>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button></div>
      {!paired ? <>
        <p>Local tools require the Windows companion on this computer. Open <b>AllFantasy-Chimmy.cmd</b> and enter the code shown in its window.</p>
        <label>Pairing code<input type="password" autoComplete="off" maxLength={64} value={code}
          onChange={e => setCode(e.target.value)} disabled={busy} /></label>
      </> : <>
        <div className={styles.tabs}>{(Object.keys(tools) as Tool[]).map(id =>
          <button type="button" key={id} disabled={busy} aria-pressed={id === tool} onClick={() => { if (id !== tool) select(id) }}>{tools[id][0]}</button>)}</div>
        <p>{tools[tool][1]} runs on this PC. Only what you send in chat goes to Chimmy.</p>
        <fieldset disabled={busy}>
          {tool === 'search' ? <>
            <label>Question<textarea rows={2} maxLength={1000} value={query} onChange={e => { clearOutput(); setQuery(e.target.value) }} /></label>
            <label>League rules (optional)<textarea rows={3} placeholder="One rule per line, up to 20 rules" maxLength={12000} value={notes} onChange={e => { clearOutput(); setNotes(e.target.value) }} /></label>
            <p>Leave rules blank to search AllFantasy reference excerpts on waivers, trades, drafts and commissioner tools.</p>
          </> : tool === 'speak' ? <>
            <label>English text · {speech.length}/300<textarea rows={5} value={speech} maxLength={300} onChange={e => { clearOutput(); setSpeech(e.target.value) }} /></label>
            <p>Starts with the first 300 characters of the latest reply or your draft. Edit before playing.</p>
          </> : <>
            <label>{tool === 'ocr' ? 'Roster screenshot · PNG, JPEG or WebP' : 'English audio · first 30 seconds'}
              <input key={tool} type="file" accept={tool === 'ocr' ? 'image/png,image/jpeg,image/webp' : 'audio/*'}
                onChange={e => {clearOutput(); setFile(e.target.files?.[0] ?? null)}} /></label>
            <p>{file ? 'Selected: ' + file.name : 'Up to 12 MB'}</p>
          </>}
        </fieldset>
      </>}
      <div className={styles.row}>
        <button type="button" className={styles.primary} disabled={busy || (!paired && !code.trim())} onClick={run}>
          {busy ? 'Working…' : paired ? tools[tool][2] : 'Connect'}
        </button>
        {paired && <button type="button" onClick={() => { reset(); setCode(''); setPaired(false) }}>Disconnect</button>}
      </div>
      {busy && <p role="status">Loading locally. The first request can take a few minutes.</p>}
      {error && <p role="alert">{error}</p>}
      {audio && <audio controls src={audio} aria-label="Local reading" />}
      {result && <>
        <label>Review before adding<textarea rows={6} value={result} onChange={e => setResult(e.target.value)} /></label>
        <p>{notice} Check names, numbers and sources. {file && file === attached ? 'Adding text will remove the original image from your draft.' : attached ? 'Your original screenshot will stay attached.' : ''}</p>
        <button className={styles.primary} type="button" disabled={disabled || !result.trim()}
          onClick={() => { onInsert(result.trim(), file === attached ? file : null); dialog.current?.close() }}>Add to draft</button>
      </>}
    </dialog>
  </>
}
