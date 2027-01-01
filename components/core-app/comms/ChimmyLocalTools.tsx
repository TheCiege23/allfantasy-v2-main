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
  spanish?: boolean
  draft: string
  answer: string
  attached: File | null
  disabled: boolean
  onInsert: (text: string, replace: File | null) => void
}

type Translate = (en: string, es: string) => string
async function request(t: Translate, path: Tool | 'health', code: string, signal: AbortSignal, body?: BodyInit) {
  const response = await fetch('http://127.0.0.1:18148/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + code },
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal, body,
  })
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: t('Check your code or reconnect with the current one.', 'Comprueba el código o vuelve a conectarte con el código actual.'),
      409: t('A local model is busy. Try again in a moment.', 'Un modelo local está ocupado. Vuelve a intentarlo en un momento.'),
      503: t('Check the local service and available memory, then retry.', 'Comprueba el servicio local y la memoria disponible. Vuelve a intentarlo.'),
    }
    throw Error(messages[response.status] || t('The local tool could not process this input. Try a different file or shorter text.', 'Prueba con otro archivo o un texto más corto.'))
  }
  return response
}

export function ChimmyLocalTools({ draft, answer, attached, disabled, onInsert, spanish }: Props) {
  const t: Translate = (en, es) => spanish ? es : en
  const labels = spanish ? {
    search: ['Buscar reglas', 'MiniLM', 'Buscar referencias'],
    transcribe: ['Nota de voz', 'Whisper', 'Transcribir audio'],
    ocr: ['Imagen de plantilla', 'PaddleOCR', 'Extraer texto'],
    speak: ['Leer en voz alta', 'Kokoro', 'Generar audio'],
  } : tools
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
        const health = await request(t, 'health', code.trim(), controller.signal)
        if ((await health.json()).service !== 'AllFantasyLocal') throw Error(t('Check the local service.', 'Comprueba el servicio local.'))
        if (!controller.signal.aborted) setPaired(true)
        return
      }
      if (upload && (!file || !file.size || file.size > 12 * 1024 * 1024)) throw Error(t('Choose a non-empty file up to 12 MB.', 'Elige un archivo que no esté vacío y que no supere los 12 MB.'))
      if (tool === 'ocr' && !/^image\/(png|jpeg|webp)$/.test(file?.type || '')) throw Error(t('Use a PNG, JPEG or WebP image.', 'Usa una imagen PNG, JPEG o WebP.'))
      const text = (tool === 'speak' ? speech : query).trim()
      if (!upload && !text) throw Error(t('Enter some text first.', 'Primero escribe algo.'))
      const body = upload ? file! : JSON.stringify(tool === 'search' ? { text, notes } : { text })
      const response = await request(t, tool, code.trim(), controller.signal, body)
      if (tool === 'speak') {
        const blob = await response.blob()
        if (!controller.signal.aborted) setAudio(URL.createObjectURL(blob))
      } else {
        const data = await response.json()
        if (controller.signal.aborted) return
        const output = tool === 'search'
          ? data.matches.map((m: { source: string; text: string }) => m.source + '\n' + m.text).join('\n\n')
          : data.text
        if (!output?.trim()) throw Error(t('No text found. Try a clearer file or a different query.', 'No se encontró texto. Prueba con un archivo más claro u otra consulta.'))
        if (data.truncated) setNotice(t('Only the first 100 image regions were read.', 'Solo se leyeron las primeras 100 zonas de la imagen.'))
        setResult(output.trim())
      }
    } catch (e) {
      if (pending.current === controller) setError(controller.signal.aborted ? t('Request timed out. Try again.', 'Se agotó el tiempo de espera. Vuelve a intentarlo.') :
        e instanceof TypeError ? t('Start AllFantasy-Chimmy.cmd on this PC and allow local network access if prompted.', 'Ejecuta AllFantasy-Chimmy.cmd en este equipo y permite el acceso a la red local si se solicita.') :
        e instanceof Error ? e.message : t('Local tools unavailable.', 'Herramientas locales no disponibles.'))
    } finally {
      window.clearTimeout(timer)
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" disabled={disabled}
      onClick={() => { select(attached ? 'ocr' : 'search'); dialog.current?.showModal() }}>{t('Local tools', 'Herramientas locales')}</button>
    <dialog className={styles.panel + " ph-no-capture ph-mask"} ref={dialog} aria-label={t('Chimmy local tools', 'Herramientas locales de Chimmy')} onClose={reset}>
      <div className={styles.row}><strong>{t('Chimmy · Local tools', 'Chimmy · Herramientas locales')}</strong>
        <button type="button" onClick={() => dialog.current?.close()}>{t('Close', 'Cerrar')}</button></div>
      {!paired ? <>
        <p>{t('Open AllFantasy-Chimmy.cmd on this Windows PC and enter the code shown in its window.', 'Abre AllFantasy-Chimmy.cmd en este equipo con Windows e introduce el código que aparece en la ventana.')}</p>
        <label>{t('Pairing code', 'Código de conexión')}<input type="password" autoComplete="off" maxLength={64} value={code}
          onChange={e => setCode(e.target.value)} disabled={busy} /></label>
      </> : <>
        <div className={styles.tabs}>{(Object.keys(tools) as Tool[]).map(id =>
          <button type="button" key={id} disabled={busy} aria-pressed={id === tool} onClick={() => { if (id !== tool) select(id) }}>{labels[id][0]}</button>)}</div>
        <p>{labels[tool][1]} {t('runs on this PC. Only what you send in chat goes to Chimmy.', 'se ejecuta en este equipo. Chimmy solo recibe lo que envías por el chat.')}</p>
        <fieldset disabled={busy}>
          {tool === 'search' ? <>
            <label>{t('Question', 'Pregunta')}<textarea rows={2} maxLength={1000} value={query} onChange={e => { clearOutput(); setQuery(e.target.value) }} /></label>
            <label>{t('League rules (optional)', 'Reglas de la liga (opcional)')}<textarea rows={3} placeholder={t('One rule per line, up to 20 rules', 'Una regla por línea, hasta 20 reglas')} maxLength={12000} value={notes} onChange={e => { clearOutput(); setNotes(e.target.value) }} /></label>
            <p>{t('Leave rules blank to search AllFantasy reference excerpts on waivers, trades, drafts and commissioner tools.', 'Deja las reglas en blanco para buscar referencias sobre agentes libres, intercambios, el draft y las herramientas del comisionado.')}</p>
          </> : tool === 'speak' ? <>
            <label>{t('English text ·', 'Texto en inglés ·')} {speech.length}/300<textarea rows={5} value={speech} maxLength={300} onChange={e => { clearOutput(); setSpeech(e.target.value) }} /></label>
            <p>{t('Starts with the first 300 characters of the latest reply or your draft. Edit before playing.', 'Puedes editar los primeros 300 caracteres de la última respuesta o del borrador antes de escucharlos.')}</p>
          </> : <>
            <label>{tool === 'ocr' ? t('Roster screenshot · PNG, JPEG or WebP', 'Captura de la plantilla · PNG, JPEG o WebP') : t('English audio · first 30 seconds', 'Audio en inglés · primeros 30 segundos')}
              <input key={tool} type="file" accept={tool === 'ocr' ? 'image/png,image/jpeg,image/webp' : 'audio/*'}
                onChange={e => {clearOutput(); setFile(e.target.files?.[0] ?? null)}} /></label>
            <p>{file ? t('Selected: ', 'Archivo elegido: ') + file.name : t('Up to 12 MB', 'Hasta 12 MB')}</p>
          </>}
        </fieldset>
      </>}
      <div className={styles.row}>
        <button type="button" className={styles.primary} disabled={busy || (!paired && !code.trim())} onClick={run}>
          {busy ? t('Working…', 'Procesando…') : paired ? labels[tool][2] : t('Connect', 'Conectar')}
        </button>
        {paired && <button type="button" onClick={() => { reset(); setCode(''); setPaired(false) }}>{t('Disconnect', 'Desconectar')}</button>}
      </div>
      {busy && <p role="status">{t('Loading locally. The first request can take a few minutes.', 'Cargando en este equipo. La primera solicitud puede tardar unos minutos.')}</p>}
      {error && <p role="alert">{error}</p>}
      {audio && <audio controls src={audio} aria-label={t('Local reading', 'Lectura local')} />}
      {result && <>
        <label>{t('Review before adding', 'Revisar antes de añadir')}<textarea rows={6} value={result} onChange={e => setResult(e.target.value)} /></label>
        <p>{notice} {t('Check names, numbers and sources.', 'Comprueba los nombres, las cifras y las fuentes.')} {file && file === attached ? t('Adding text will remove the original image from your draft.', 'Al añadir el texto se quitará la imagen original del borrador.') : attached ? t('Your original screenshot will stay attached.', 'La captura original seguirá adjunta.') : ''}</p>
        <button className={styles.primary} type="button" disabled={disabled || !result.trim()}
          onClick={() => { onInsert(result.trim(), file === attached ? file : null); dialog.current?.close() }}>{t('Add to draft', 'Añadir al borrador')}</button>
      </>}
    </dialog>
  </>
}
