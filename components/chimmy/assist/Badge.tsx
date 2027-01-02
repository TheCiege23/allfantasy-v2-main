'use client'

import { useEffect, useRef, useState } from 'react'
import type { studioCopy } from './copy'
import styles from './Studio.module.css'

const shapes = ['shield', 'round', 'diamond'] as const
const outlines = [
  'M256 40L448 100V247Q446 385 256 478Q66 385 64 247V100Z',
  'M256 42a214 214 0 1 1 0 428a214 214 0 1 1 0 -428Z',
  'M256 24L498 256L256 488L14 256Z',
]
const colors = ['teal', 'gold', 'red', 'purple'] as const
const palettes = [['#142646','#62eee1'], ['#111722','#ffcd5b'], ['#a61a38','#fffaf3'], ['#542986','#e4e6fc']]
const animals = ['wolf','falcon','bear','tiger','dragon','shark'] as const

function blobFor(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(), 'image/png'))
}

export function Badge({ m, leagueId }: { m: typeof studioCopy.en; leagueId?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const task = useRef<AbortController | null>(null)
  const [name, setName] = useState('AF')
  const [color, setColor] = useState(0)
  const [shape, setShape] = useState(0)
  const [available, setAvailable] = useState(false)
  const [animal, setAnimal] = useState(0)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<'avatar' | 'logo' | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/chimmy/assist', { cache: 'no-store', signal: controller.signal, redirect: 'error' })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setAvailable(data?.artwork === true) })
      .catch(() => { /* Monograms work offline. */ })
    return () => { controller.abort(); task.current?.abort() }
  }, [])

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const [bg, ink] = palettes[color]
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, 512, 512)
    ctx.strokeStyle = ink
    ctx.lineWidth = 18
    ctx.lineJoin = 'round'
    ctx.stroke(new Path2D(outlines[shape]))
    ctx.fillStyle = ink
    ctx.fill(new Path2D('M256 100L266 125L293 127L273 145L279 172L256 157L233 172L239 145L219 127L246 125Z'))
    ctx.fill(new Path2D('M153 338L256 357L359 338L256 393Z'))
    ctx.textAlign = 'center'
    ctx.font = '900 130px system-ui'
    ctx.fillText(name.trim().toUpperCase().slice(0, 3) || 'AF', 256, 300, 286)
    setNote('')
    setPending(null)
  }, [color, name, animal, shape])

  async function generate() {
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setNote('')
    setPending(null)
    try {
      const res = await fetch('/api/chimmy/assist', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-chimmy-tool': 'assist' },
        body: JSON.stringify({ task: 'art', animal, color }), signal: controller.signal,
      })
      if (!res.ok) return setNote(res.status === 429 ? m.limit : [402,403].includes(res.status) ? m.plan : m.fallback)
      const image = await createImageBitmap(await res.blob())
      if (!controller.signal.aborted) canvas.current?.getContext('2d')?.drawImage(image, 0, 0, 512, 512)
      image.close()
    } catch {
      if (!controller.signal.aborted) setNote(m.fallback)
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  async function save(target: 'avatar' | 'logo' | 'download') {
    if (!canvas.current || busy) return
    setBusy(true)
    setNote('')
    try {
      const blob = await blobFor(canvas.current)
      if (target === 'download') {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = 'allfantasy-badge.png'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
        return
      }
      if (target === 'logo' && !leagueId) return
      const url = target === 'avatar' ? '/api/user/profile/avatar' :
        '/api/commissioner/leagues/' + encodeURIComponent(leagueId!) + '/logo'
      const body = new FormData()
      body.append('file', blob, 'badge.png')
      const res = await fetch(url, { method: 'POST', body, redirect: 'error' })
      setNote(res.ok ? m.saved : m.fail)
    } catch { setNote(m.fail) }
    finally { setBusy(false); setPending(null) }
  }

  return <>
    <p>{available ? m.badge : m.instant}</p>
    <canvas ref={canvas} width={512} height={512} aria-label={m.preview} />
    <div className={styles.line}>
      <label>{m.name}<input maxLength={3} disabled={busy} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>{m.palette}<select value={color} disabled={busy} onChange={e => setColor(Number(e.target.value))}>
        {colors.map((c, i) => <option key={c} value={i}>{m[c]}</option>)}
      </select></label>
      <label>{m.shape}<select value={shape} disabled={busy} onChange={e => setShape(Number(e.target.value))}>
        {shapes.map((s, i) => <option key={s} value={i}>{m[s]}</option>)}
      </select></label>
      {available && <label>{m.animal}<select value={animal} disabled={busy} onChange={e => setAnimal(Number(e.target.value))}>
        {animals.map((a, i) => <option key={a} value={i}>{m[a]}</option>)}
      </select></label>}
    </div>
    {pending ? <div className={styles.actions}>
      <strong>{m[pending]}</strong>
      <button type="button" disabled={busy} onClick={() => setPending(null)}>{m.back}</button>
      <button type="button" disabled={busy} onClick={() => save(pending)}>{m.confirm}</button>
    </div> : <div className={styles.actions}>
      {available && <button type="button" disabled={busy} className={styles.primary} onClick={generate}>{m.generate}</button>}
      <button type="button" disabled={busy} onClick={() => save('download')}>{m.download}</button>
      <button type="button" disabled={busy} onClick={() => setPending('avatar')}>{m.avatar}</button>
      {leagueId && <button type="button" disabled={busy} onClick={() => setPending('logo')}>{m.logo}</button>}
    </div>}
    {busy && <p role="status">{m.generating}</p>}
    {note && <p role="status">{note}</p>}
  </>
}
