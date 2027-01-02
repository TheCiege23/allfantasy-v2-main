'use client'

import { useEffect, useRef, useState } from 'react'
import { Studio } from '@/components/chimmy/assist/Studio'
import { flushSync } from 'react-dom'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import styles from './ChimmyLocalTools.module.css'

const copy = defineMessages({
  en: {
    search: 'Find rules',
    transcribe: 'Voice note',
    ocr: 'Scan roster',
    speak: 'Read aloud',
    tools: 'Chimmy tools',
    close: 'Close',
    start: 'Start recording',
    permission: 'Waiting for microphone access…',
    noMic: 'Microphone unavailable. Allow microphone access or choose a recording.',
    stop: 'Stop and transcribe',
    recording: 'Recording…',
    audioHint: 'English · first 30 seconds · up to 5 MB',
    audio: 'Choose a recording',
    image: 'Choose a roster image',
    imageHint: 'PNG, JPEG or WebP · up to 5 MB',
    attached: 'Scan attached screenshot',
    processing: 'Processing in AllFantasy…',
    review: 'Review before adding',
    add: 'Add to draft',
    replace: 'Adding this text removes the scanned attachment from your draft.',
    empty: 'No text found. Try a clearer image or recording.',
    truncated: 'Only part of the image could be read. Check names and numbers.',
    invalid: 'Check the format and file size, then try again.',
    unavailable: 'This tool is unavailable right now. You can still type in chat.',
    locked: 'Check your plan for Chimmy access.',
    signIn: 'Sign in again to use Chimmy.',
    limit: 'You’ve reached a usage limit. Try again later.',
    question: 'What rule are you looking for?',
    custom: 'Search your own rules',
    notes: 'Paste up to 20 rules, one per line.',
    long: 'Use up to 20 rules of 600 characters each.',
    general: 'General guidance. Your league settings may differ.',
    match: 'Matches from your pasted rules',
    text: 'Text to read in English',
    play: 'Play',
    playHint: 'Use the player below if playback doesn’t start.',
    device: 'Reading with your device’s voice.',
    more: 'Read next part',
    privacy: 'AllFantasy processes the selected content. Review before sending it to chat.',
    waivers: 'Waiver claims process on your league’s waiver schedule. Check the processing day and time before dropping a player.',
    faab: 'In a FAAB league, bids use your free agent budget. Check your remaining balance, minimum bid and tiebreaker.',
    trade: 'For trades, check the trade deadline, review period and any commissioner or league veto rules.',
    draft: 'In a snake draft, the pick order reverses each round. A linear draft repeats the same order.',
    lineup: 'Lineup locks can apply at each player’s game time or to your whole roster at a weekly deadline. Check your league’s lock setting.',
    scoring: 'Scoring varies by league. In football, full PPR gives one point per reception and half PPR gives half a point.',
    playoffs: 'For playoff qualification, check the number of teams, division winners, byes and standings tiebreakers.',
    commissioner: 'Ask your commissioner about custom rules, scoring changes and disputes. Check the league bylaws before requesting a change.',
  },
  es: {
    search: 'Buscar reglas',
    transcribe: 'Nota de voz',
    ocr: 'Leer plantilla',
    speak: 'Leer en voz alta',
    tools: 'Herramientas de Chimmy',
    close: 'Cerrar',
    start: 'Grabar',
    permission: 'Esperando permiso para usar el micrófono…',
    noMic: 'Micrófono no disponible. Permite el acceso o elige una grabación.',
    stop: 'Detener y transcribir',
    recording: 'Grabando…',
    audioHint: 'Inglés · primeros 30 segundos · hasta 5 MB',
    audio: 'Elegir una grabación',
    image: 'Elegir una imagen de la plantilla',
    imageHint: 'PNG, JPEG o WebP · hasta 5 MB',
    attached: 'Leer la captura adjunta',
    processing: 'Procesando en AllFantasy…',
    review: 'Revisar antes de añadir',
    add: 'Añadir al borrador',
    replace: 'Al añadir el texto se quitará la captura del borrador.',
    empty: 'No se encontró texto. Prueba con una imagen o grabación más clara.',
    truncated: 'Solo se pudo leer parte de la imagen. Revisa nombres y números.',
    invalid: 'Revisa el formato y el tamaño del archivo e inténtalo de nuevo.',
    unavailable: 'La herramienta no está disponible. Puedes seguir escribiendo en el chat.',
    locked: 'Consulta el acceso a Chimmy en tu plan.',
    signIn: 'Inicia sesión de nuevo para usar Chimmy.',
    limit: 'Alcanzaste un límite de uso. Inténtalo más tarde.',
    question: '¿Qué regla buscas?',
    custom: 'Buscar en tus reglas',
    notes: 'Pega hasta 20 reglas, una por línea.',
    long: 'Usa hasta 20 reglas de 600 caracteres cada una.',
    general: 'Orientación general. La configuración de tu liga puede variar.',
    match: 'Resultados de tus reglas',
    text: 'Texto para leer en inglés',
    play: 'Reproducir',
    playHint: 'Usa el reproductor si el audio no comienza.',
    device: 'Leyendo con la voz de tu dispositivo.',
    more: 'Leer la siguiente parte',
    privacy: 'AllFantasy procesa el contenido seleccionado. Revísalo antes de enviarlo al chat.',
    waivers: 'El procesamiento de reclamos sigue el calendario de tu liga. Revisa el día y la hora antes de soltar a un jugador.',
    faab: 'En una liga FAAB, las ofertas usan tu presupuesto de agentes libres. Revisa el saldo, la oferta mínima y el desempate.',
    trade: 'Para los intercambios, revisa la fecha límite, el plazo de revisión y las reglas de veto del comisionado o de la liga.',
    draft: 'En un draft serpiente se invierte el orden cada ronda. En un draft lineal se repite el orden.',
    lineup: 'La alineación puede bloquearse al empezar el partido de cada jugador o en una fecha semanal. Revisa la configuración de tu liga.',
    scoring: 'La puntuación varía por liga. En fútbol americano, PPR completo otorga un punto por recepción y medio PPR otorga medio punto.',
    playoffs: 'Para la clasificación a playoffs, revisa los cupos, ganadores de división, descansos y criterios de desempate.',
    commissioner: 'Consulta al comisionado sobre reglas especiales, cambios de puntuación y disputas. Revisa el reglamento antes de pedir un cambio.',
  },
})

// Match the action in the composer to exactly one server operation.
const icons = {
  transcribe: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3',
  ocr: 'M3 8V4h4 M17 4h4v4 M21 16v4h-4 M7 20H3v-4 M3 12h18 M8 8h8 M8 16h5',
  search: 'M17 10a7 7 0 1 1-14 0a7 7 0 0 1 14 0 M15 15l6 6',
  speak: 'M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
}
type Tool = keyof typeof icons
type Props = {
  leagueId?: string
  summarySeed?: string
  language?: string | null
  draft: string
  answer: string
  attached: File | null
  disabled: boolean
  onInsert: (text: string, replace: File | null) => void
}

function segments(value: string) {
  const parts: string[] = []
  let rest = value.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[_*\x60>#]/g, ' ').replace(/\s+/g, ' ').trim()
  while (rest) {
    const space = rest.lastIndexOf(' ', 300)
    const end = rest.length > 300 && space > 150 ? space : 300
    parts.push(rest.slice(0, end))
    rest = rest.slice(end).trimStart()
  }
  return parts
}

export function ChimmyLocalTools({ draft, answer, attached, disabled, onInsert, language, leagueId, summarySeed }: Props) {
  const m = messagesFor(copy, language)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const player = useRef<HTMLAudioElement>(null)
  const pending = useRef<AbortController | null>(null)
  const microphone = useRef<MediaRecorder | null>(null)
  const [tool, setTool] = useState<Tool | null>(null)
  const [step, setStep] = useState<'idle' | 'permission' | 'recording' | 'busy'>('idle')
  const [question, setQuestion] = useState('')
  const [notes, setNotes] = useState('')
  const [parts, setParts] = useState<string[]>([])
  const [speech, setSpeech] = useState('')
  const [audio, setAudio] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [original, setOriginal] = useState<File | null>(null)
  const [warning, setWarning] = useState('')
  const [error, setError] = useState('')

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (audio && player.current) void player.current.play()?.catch(() => {})
    return () => { if (audio) URL.revokeObjectURL(audio) }
  }, [audio])

  function close() {
    pending.current?.abort()
    dialog.current?.close()
    setTool(null)
    setAudio('')
    setStep('idle')
    setOriginal(null)
    setQuestion('')
    setNotes('')
    setSpeech('')
    setParts([])
    setResult(null)
    setError('')
    setWarning('')
  }

  function start() {
    pending.current?.abort()
    pending.current = new AbortController()
    setWarning('')
    setError('')
    setResult(null)
    setAudio('')
    return pending.current.signal
  }

  async function run(action: Tool, body: Blob | string, file: File | null = null) {
    const signal = start()
    setOriginal(file)
    setStep('busy')
    try {
      if (typeof body !== 'string' && (!body.size || body.size > 5 * 1024 * 1024)) {
        setError(m.invalid)
        return
      }
      const response = await fetch('/api/chimmy/tools', {
        method: 'POST', credentials: 'same-origin', redirect: 'error', signal, body,
        headers: { 'x-chimmy-tool': action, 'content-type': typeof body === 'string' ? 'application/json' : body.type },
      })
      if (signal.aborted) return
      if (!response.ok) {
        if (action === 'speak' && [503, 504].includes(response.status) && window.speechSynthesis && window.SpeechSynthesisUtterance) {
          const utterance = new SpeechSynthesisUtterance(JSON.parse(String(body)).text)
          utterance.lang = 'en-US'
          utterance.onerror = () => { if (!signal.aborted) setError(m.unavailable) }
          signal.addEventListener('abort', () => window.speechSynthesis.cancel(), { once: true })
          window.speechSynthesis.speak(utterance)
          setWarning(m.device)
          return
        }
        const messages: Record<number, string> = {
          400: m.invalid, 401: m.signIn, 402: m.locked, 403: m.locked, 413: m.invalid,
          415: m.invalid, 422: m.invalid, 429: m.limit,
        }
        setError(messages[response.status] || m.unavailable)
        return
      }
      if (action === 'speak') {
        const blob = await response.blob()
        if (!signal.aborted) setAudio(URL.createObjectURL(blob))
        return
      }
      const data = await response.json()
      if (signal.aborted) return
      if (data.text?.trim()) setResult(data.text.trim())
      else setError(m.empty)
      if (data.truncated) setWarning(m.truncated)
    } catch {
      if (!signal.aborted) setError(m.unavailable)
    } finally {
      if (!signal.aborted) setStep('idle')
    }
  }

  async function record() {
    const signal = start()
    setStep('permission')
    let stream: MediaStream | undefined
    const stopTracks = () => stream?.getTracks().forEach(track => track.stop())
    try {
      if (!window.MediaRecorder) throw Error()
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (signal.aborted) return stopTracks()
      const recorder = new MediaRecorder(stream)
      microphone.current = recorder
      const chunks: Blob[] = []
      const timer = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 30000)
      const release = () => {
        window.clearTimeout(timer)
        if (recorder.state === 'recording') recorder.stop()
        stopTracks()
        microphone.current = null
      }
      signal.addEventListener('abort', release, { once: true })
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      recorder.onstop = () => {
        if (signal.aborted) return
        signal.removeEventListener('abort', release)
        release()
        void run('transcribe', new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || 'audio/webm' }))
      }
      recorder.onerror = () => {
        if (signal.aborted) return
        pending.current?.abort()
        setError(m.noMic)
        setStep('idle')
      }
      recorder.start()
      setStep('recording')
    } catch {
      stopTracks()
      if (signal.aborted) return
      pending.current?.abort()
      setError(m.noMic)
      setStep('idle')
    }
  }

  function search(text: string, pasted: string) {
    const lines = pasted.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (lines.length > 20 || lines.some(line => line.length > 600)) return setError(m.long)
    const rules = lines.length ? lines : [m.waivers, m.faab, m.trade, m.draft, m.lineup, m.scoring, m.playoffs, m.commissioner]
    void run('search', JSON.stringify({ text: text.trim(), rules, custom: lines.length > 0 }))
  }

  function read(queue: string[]) {
    const [text, ...remaining] = queue
    setSpeech(text || '')
    setParts(remaining)
    if (text) void run('speak', JSON.stringify({ text }))
  }

  function choose(action: Tool) {
    // Keep inactive form controls out of the composer. Mount now to preserve the
    // user gesture needed by the native picker and microphone permission prompt.
    flushSync(() => setTool(action))
    dialog.current?.showModal()
    if (action === 'transcribe') void record()
    if (action === 'ocr') {
      if (attached) void run('ocr', attached, attached)
      else input.current?.click()
    }
    if (action === 'speak') read(segments(answer.trim() || draft))
    if (action === 'search') {
      const text = draft.trim().slice(0, 600)
      setQuestion(text)
      if (text) search(text, '')
    }
  }

  const idle = step === 'idle'
  return (
    <>
      <div className={styles.tools} role="group" aria-label={m.tools}>
        {(Object.keys(icons) as Tool[]).map(action => (
          <button type="button" key={action} disabled={disabled} onClick={() => choose(action)}
            title={action === 'ocr' && attached ? m.attached : m[action]}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={icons[action]} />
            </svg>
            {m[action]}
          </button>
        ))}
        <Studio language={language} disabled={disabled} seed={draft} summarySeed={summarySeed} leagueId={leagueId} onInsert={text => onInsert(text, null)} />
      </div>
      {tool && <dialog ref={dialog} className={styles.panel} aria-label={m[tool]}
        onCancel={event => { event.preventDefault(); close() }}>
        <div className={styles.row}>
          <strong>{m[tool]}</strong>
          <button type="button" onClick={close}>{m.close}</button>
        </div>
        <p>{m.privacy}</p>
        {tool === 'ocr' && <input hidden ref={input} type="file" aria-label={m.image} accept="image/png,image/jpeg,image/webp"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file && dialog.current?.open) void run('ocr', file)
          }} />}
        {tool === 'ocr' && (
          <>
            <p>{m.imageHint}</p>
            <button type="button" disabled={!idle} onClick={() => input.current?.click()}>{m.image}</button>
          </>
        )}
        {tool === 'transcribe' && (
          <>
            <p>{m.audioHint}</p>
            {step === 'permission' && <p role="status">{m.permission}</p>}
            {step === 'recording' && (
              <div className={styles.row}>
                <strong role="status">{m.recording}</strong>
                <button type="button" className={styles.primary} onClick={() => {
                  if (microphone.current?.state === 'recording') microphone.current.stop()
                }}>{m.stop}</button>
              </div>
            )}
            {idle && (
              <>
                <button type="button" onClick={record}>{m.start}</button>
                <label>{m.audio}
                  <input type="file" accept="audio/*,video/webm,video/mp4" onChange={event => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void run('transcribe', file)
                  }} />
                </label>
              </>
            )}
          </>
        )}
        {tool === 'search' && (
          <form onSubmit={event => { event.preventDefault(); if (idle && question.trim()) search(question, notes) }}>
            <fieldset disabled={!idle}>
              <label>{m.question}
                <input maxLength={600} value={question} onChange={event => {
                  setQuestion(event.target.value)
                  setResult(null)
                }} />
              </label>
              <details>
                <summary>{m.custom}</summary>
                <textarea aria-label={m.notes} value={notes} placeholder={m.notes} rows={4} onChange={event => {
                  setNotes(event.target.value)
                  setResult(null)
                }} />
              </details>
              <p>{notes.trim() ? m.match : m.general}</p>
              <button type="submit" disabled={!question.trim()}>{m.search}</button>
            </fieldset>
          </form>
        )}
        {tool === 'speak' && (
          <>
            <label>{m.text}
              <textarea rows={3} maxLength={300} disabled={!idle} value={speech} onChange={event => {
                setSpeech(event.target.value)
                setParts([])
                setAudio('')
              }} />
            </label>
            {audio && (
              <>
                <audio aria-label={m.speak} ref={player} src={audio} controls />
                <p>{m.playHint}</p>
              </>
            )}
            <div className={styles.row}>
              {!audio && <button type="button" disabled={!idle || !speech.trim()}
                onClick={() => read([speech, ...parts])}>{m.play}</button>}
              {parts.length > 0 && <button type="button" disabled={!idle} onClick={() => read(parts)}>{m.more}</button>}
            </div>
          </>
        )}
        {step === 'busy' && <p role="status">{m.processing}</p>}
        {warning && <p role="status">{warning}</p>}
        {error && <p role="alert">{error}</p>}
        {result !== null && (
          <>
            <label>{m.review}
              <textarea rows={5} value={result} onChange={event => setResult(event.target.value)} />
            </label>
            {original && original === attached && <p>{m.replace}</p>}
            <button type="button" className={styles.primary} disabled={disabled || !result.trim()} onClick={() => {
              onInsert(result.trim(), original)
              close()
            }}>{m.add}</button>
          </>
        )}
      </dialog>}
    </>
  )
}
