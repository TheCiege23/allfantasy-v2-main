'use client'

import { useEffect, useRef, useState } from 'react'
import styles from './ChimmyLocalTools.module.css'

import { defineMessages, messagesFor } from '@/lib/i18n/messages'

const tools = { search: 'MiniLM', transcribe: 'Whisper', ocr: 'PaddleOCR', speak: 'Kokoro' } as const
const localToolsMessages = defineMessages({
  en: {
    search: 'Find rules',
    searchAction: 'Search references',
    transcribe: 'Voice note',
    transcribeAction: 'Transcribe audio',
    ocr: 'Roster image',
    ocrAction: 'Extract text',
    speak: 'Read aloud',
    speakAction: 'Generate audio',
    badCode: 'Check your code or reconnect with the current one.',
    busy: 'A local model is busy. Try again in a moment.',
    lowMemory: 'Check the local service and available memory, then retry.',
    invalidInput: 'The local tool could not process this input. Try a different file or shorter text.',
    checkService: 'Check the local service.',
    chooseFile: 'Choose a non-empty file up to 12 MB.',
    formats: 'Use a PNG, JPEG or WebP image.',
    enterText: 'Enter some text first.',
    noText: 'No text found. Try a clearer file or a different query.',
    truncated: 'Only the first 100 image regions were read.',
    timedOut: 'Request timed out. Try again.',
    startService: 'Start AllFantasy-Chimmy.cmd on this PC and allow local network access if prompted.',
    unavailable: 'Local tools unavailable.',
    tools: 'Local tools',
    dialog: 'Chimmy local tools',
    title: 'Chimmy · Local tools',
    close: 'Close',
    setup: 'Open AllFantasy-Chimmy.cmd on this Windows PC and enter the code shown in its window.',
    pairingCode: 'Pairing code',
    localOnly: 'runs on this PC. Only what you send in chat goes to Chimmy.',
    question: 'Question',
    rules: 'League rules (optional)',
    rulesHint: 'One rule per line, up to 20 rules',
    references: 'Leave rules blank to search AllFantasy reference excerpts on waivers, trades, drafts and commissioner tools.',
    textLabel: 'English text ·',
    preview: 'Starts with the first 300 characters of the latest reply or your draft. Edit before playing.',
    screenshot: 'Roster screenshot · PNG, JPEG or WebP',
    audio: 'English audio · first 30 seconds',
    selected: 'Selected: ',
    limit: 'Up to 12 MB',
    working: 'Working…',
    connect: 'Connect',
    disconnect: 'Disconnect',
    loading: 'Loading locally. The first request can take a few minutes.',
    reading: 'Local reading',
    review: 'Review before adding',
    checkDetails: 'Check names, numbers and sources.',
    removeImage: 'Adding text will remove the original image from your draft.',
    keepImage: 'Your original screenshot will stay attached.',
    insert: 'Add to draft',
  },
  es: {
    search: 'Buscar reglas',
    searchAction: 'Buscar referencias',
    transcribe: 'Nota de voz',
    transcribeAction: 'Transcribir audio',
    ocr: 'Imagen de plantilla',
    ocrAction: 'Extraer texto',
    speak: 'Leer en voz alta',
    speakAction: 'Generar audio',
    badCode: 'Comprueba el código o vuelve a conectarte con el código actual.',
    busy: 'Un modelo local está ocupado. Vuelve a intentarlo en un momento.',
    lowMemory: 'Comprueba el servicio local y la memoria disponible. Vuelve a intentarlo.',
    invalidInput: 'Prueba con otro archivo o un texto más corto.',
    checkService: 'Comprueba el servicio local.',
    chooseFile: 'Elige un archivo que no esté vacío y que no supere los 12 MB.',
    formats: 'Usa una imagen PNG, JPEG o WebP.',
    enterText: 'Primero escribe algo.',
    noText: 'No se encontró texto. Prueba con un archivo más claro u otra consulta.',
    truncated: 'Solo se leyeron las primeras 100 zonas de la imagen.',
    timedOut: 'Se agotó el tiempo de espera. Vuelve a intentarlo.',
    startService: 'Ejecuta AllFantasy-Chimmy.cmd en este equipo y permite el acceso a la red local si se solicita.',
    unavailable: 'Herramientas locales no disponibles.',
    tools: 'Herramientas locales',
    dialog: 'Herramientas locales de Chimmy',
    title: 'Chimmy · Herramientas locales',
    close: 'Cerrar',
    setup: 'Abre AllFantasy-Chimmy.cmd en este equipo con Windows e introduce el código que aparece en la ventana.',
    pairingCode: 'Código de conexión',
    localOnly: 'se ejecuta en este equipo. Chimmy solo recibe lo que envías por el chat.',
    question: 'Pregunta',
    rules: 'Reglas de la liga (opcional)',
    rulesHint: 'Una regla por línea, hasta 20 reglas',
    references: 'Deja las reglas en blanco para buscar referencias sobre agentes libres, intercambios, el draft y las herramientas del comisionado.',
    textLabel: 'Texto en inglés ·',
    preview: 'Puedes editar los primeros 300 caracteres de la última respuesta o del borrador antes de escucharlos.',
    screenshot: 'Captura de la plantilla · PNG, JPEG o WebP',
    audio: 'Audio en inglés · primeros 30 segundos',
    selected: 'Archivo elegido: ',
    limit: 'Hasta 12 MB',
    working: 'Procesando…',
    connect: 'Conectar',
    disconnect: 'Desconectar',
    loading: 'Cargando en este equipo. La primera solicitud puede tardar unos minutos.',
    reading: 'Lectura local',
    review: 'Revisar antes de añadir',
    checkDetails: 'Comprueba los nombres, las cifras y las fuentes.',
    removeImage: 'Al añadir el texto se quitará la imagen original del borrador.',
    keepImage: 'La captura original seguirá adjunta.',
    insert: 'Añadir al borrador',
  },
})

type Tool = keyof typeof tools
type Props = {
  language?: string | null
  draft: string
  answer: string
  attached: File | null
  disabled: boolean
  onInsert: (text: string, replace: File | null) => void
}

async function request(m: typeof localToolsMessages.en, path: Tool | 'health', code: string, signal: AbortSignal, body?: BodyInit) {
  const response = await fetch('http://127.0.0.1:18148/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + code },
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal, body,
  })
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: m.badCode,
      409: m.busy,
      503: m.lowMemory,
    }
    throw Error(messages[response.status] || m.invalidInput)
  }
  return response
}

export function ChimmyLocalTools({ draft, answer, attached, disabled, onInsert, language }: Props) {
  const m = messagesFor(localToolsMessages, language)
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
        const health = await request(m, 'health', code.trim(), controller.signal)
        if ((await health.json()).service !== 'AllFantasyLocal') throw Error(m.checkService)
        if (!controller.signal.aborted) setPaired(true)
        return
      }
      if (upload && (!file || !file.size || file.size > 12 * 1024 * 1024)) throw Error(m.chooseFile)
      if (tool === 'ocr' && !/^image\/(png|jpeg|webp)$/.test(file?.type || '')) throw Error(m.formats)
      const text = (tool === 'speak' ? speech : query).trim()
      if (!upload && !text) throw Error(m.enterText)
      const body = upload ? file! : JSON.stringify(tool === 'search' ? { text, notes } : { text })
      const response = await request(m, tool, code.trim(), controller.signal, body)
      if (tool === 'speak') {
        const blob = await response.blob()
        if (!controller.signal.aborted) setAudio(URL.createObjectURL(blob))
      } else {
        const data = await response.json()
        if (controller.signal.aborted) return
        const output = tool === 'search'
          ? data.matches.map((m: { source: string; text: string }) => m.source + '\n' + m.text).join('\n\n')
          : data.text
        if (!output?.trim()) throw Error(m.noText)
        if (data.truncated) setNotice(m.truncated)
        setResult(output.trim())
      }
    } catch (e) {
      if (pending.current === controller) setError(controller.signal.aborted ? m.timedOut :
        e instanceof TypeError ? m.startService :
        e instanceof Error ? e.message : m.unavailable)
    } finally {
      window.clearTimeout(timer)
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" disabled={disabled}
      onClick={() => { select(attached ? 'ocr' : 'search'); dialog.current?.showModal() }}>{m.tools}</button>
    <dialog className={styles.panel + " ph-no-capture ph-mask"} ref={dialog} aria-label={m.dialog} onClose={reset}>
      <div className={styles.row}><strong>{m.title}</strong>
        <button type="button" onClick={() => dialog.current?.close()}>{m.close}</button></div>
      {!paired ? <>
        <p>{m.setup}</p>
        <label>{m.pairingCode}<input type="password" autoComplete="off" maxLength={64} value={code}
          onChange={e => setCode(e.target.value)} disabled={busy} /></label>
      </> : <>
        <div className={styles.tabs}>{(Object.keys(tools) as Tool[]).map(id =>
          <button type="button" key={id} disabled={busy} aria-pressed={id === tool} onClick={() => { if (id !== tool) select(id) }}>{m[id]}</button>)}</div>
        <p>{tools[tool]} {m.localOnly}</p>
        <fieldset disabled={busy}>
          {tool === 'search' ? <>
            <label>{m.question}<textarea rows={2} maxLength={1000} value={query} onChange={e => { clearOutput(); setQuery(e.target.value) }} /></label>
            <label>{m.rules}<textarea rows={3} placeholder={m.rulesHint} maxLength={12000} value={notes} onChange={e => { clearOutput(); setNotes(e.target.value) }} /></label>
            <p>{m.references}</p>
          </> : tool === 'speak' ? <>
            <label>{m.textLabel} {speech.length}/300<textarea rows={5} value={speech} maxLength={300} onChange={e => { clearOutput(); setSpeech(e.target.value) }} /></label>
            <p>{m.preview}</p>
          </> : <>
            <label>{tool === 'ocr' ? m.screenshot : m.audio}
              <input key={tool} type="file" accept={tool === 'ocr' ? 'image/png,image/jpeg,image/webp' : 'audio/*'}
                onChange={e => {clearOutput(); setFile(e.target.files?.[0] ?? null)}} /></label>
            <p>{file ? m.selected + file.name : m.limit}</p>
          </>}
        </fieldset>
      </>}
      <div className={styles.row}>
        <button type="button" className={styles.primary} disabled={busy || (!paired && !code.trim())} onClick={run}>
          {busy ? m.working : paired ? m[`${tool}Action` as const] : m.connect}
        </button>
        {paired && <button type="button" onClick={() => { reset(); setCode(''); setPaired(false) }}>{m.disconnect}</button>}
      </div>
      {busy && <p role="status">{m.loading}</p>}
      {error && <p role="alert">{error}</p>}
      {audio && <audio controls src={audio} aria-label={m.reading} />}
      {result && <>
        <label>{m.review}<textarea rows={6} value={result} onChange={e => setResult(e.target.value)} /></label>
        <p>{notice} {m.checkDetails} {file && file === attached ? m.removeImage : attached ? m.keepImage : ''}</p>
        <button className={styles.primary} type="button" disabled={disabled || !result.trim()}
          onClick={() => { onInsert(result.trim(), file === attached ? file : null); dialog.current?.close() }}>{m.insert}</button>
      </>}
    </dialog>
  </>
}
