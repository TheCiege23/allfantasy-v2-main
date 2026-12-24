'use client'

import { useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ChevronDown, Search, X } from 'lucide-react'
import { defineMessages } from '@/lib/i18n/messages'
import { useMessages } from '@/components/i18n/useMessages'
import './league-finder.css'

const text = defineMessages({
  en: {
    browse: 'Browse sections', teams: 'Find a team', settings: (tab: string) => 'Find in ' + tab,
    tools: 'Find a commissioner tool', mine: 'My team', clear: 'Clear search',
    empty: 'No matches here. Try a shorter name.', results: (n: number) => n === 1 ? '1 match' : n + ' matches',
    line: 'Playoff line',
  },
  es: {
    browse: 'Ver secciones', teams: 'Buscar equipo', settings: (tab: string) => 'Buscar en ' + tab,
    tools: 'Buscar herramienta de comisionado', mine: 'Mi equipo', clear: 'Borrar búsqueda',
    empty: 'Sin resultados. Prueba un nombre más corto.', results: (n: number) => n === 1 ? '1 resultado' : n + ' resultados',
    line: 'Corte de playoffs',
  },
})

type Mode = 'teams' | 'settings' | 'tools'
type Entry = { target: HTMLElement; name: string; group: string }

function normalize(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

// Read only the labels rendered for this viewer. Never index editor values or hidden tabs.
function entries(root: HTMLElement, mode: Mode): Entry[] {
  const selector = mode === 'teams' ? '[data-find-team]' : mode === 'tools' ? '.af-ch-fold-title, .af-lsh-door-head > span, .af-lsh-card-head h2, .af-lsh-nav > .af-lsh-row-copy > span:first-child, .af-lsh-task-title' :
    '[data-find-member], .af-lsh-card-head h2, .af-lsh-row-copy > span:first-child, .af-lsh-task-title'
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).flatMap(node => {
    if (node.closest('[hidden],[aria-hidden="true"],[role="dialog"]')) return []
    const target = node.closest<HTMLElement>('[data-find-member],[data-find-team],.af-ch-fold,.af-lsh-door,.af-lsh-row,.af-lsh-task,.af-lsh-card') ?? node
    const name = (node.dataset.findTeam ?? node.dataset.findMember ?? node.textContent ?? '').trim()
    const section = mode === 'tools' ? node.closest('.af-ch-grp,.af-lsh-door')?.querySelector('.af-ch-group,.af-lsh-door-head') :
      mode === 'settings' ? node.closest('.af-lsh-card')?.querySelector('.af-lsh-card-head h2') : null
    const group = section?.textContent?.trim() ?? ''
    return name ? [{ name, target, group: name === group ? '' : group }] : []
  })
}

export function LeagueFinder({ mode, tab = '', mine = false, line = false, onDoor, children }: {
  mode: Mode; children?: ReactNode; tab?: string; mine?: boolean; line?: boolean; onDoor?: (id: string) => void
}) {
  const m = useMessages(text)
  const input = useRef<HTMLInputElement>(null)
  const [browsing, setBrowsing] = useState(false)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Entry[]>([])
  const label = mode === 'settings' ? m.settings(tab) : m[mode]
  const scope = () => input.current?.closest<HTMLElement>('[data-find-scope]')
  function search(value: string) {
    setBrowsing(false)
    setQuery(value)
    const root = scope()
    const terms = normalize(value).split(/\s+/)
    setMatches(root && terms[0] ? entries(root, mode).filter(e => {
      const name = normalize(e.name + ' ' + e.group)
      return terms.every(term => name.includes(term))
    }) : [])
  }
  function clear() {
    search('')
    input.current?.focus()
  }
  function jump(node?: HTMLElement | null) {
    if (!node?.isConnected || !scope()?.contains(node)) { search(query); return }
    for (let el: HTMLElement | null = node; el; el = el.parentElement) {
      if (el instanceof HTMLDetailsElement) {
        if (el.dataset.door && onDoor) onDoor(el.dataset.door)
        else el.open = true
      }
    }
    const fold = node.querySelector<HTMLDetailsElement>(':scope > details')
    if (fold) fold.open = true
    const target = node.querySelector<HTMLElement>(':scope > summary, :scope > details > summary') ?? node
    if (target.tabIndex < 0) target.tabIndex = -1
    search('')
    requestAnimationFrame(() => {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'center', inline: 'nearest' })
    })
  }
  return <div className="league-find" role="search" aria-label={label}
    onKeyDown={e => {
      if (e.key === 'Escape' && (query || browsing)) { e.preventDefault(); e.stopPropagation(); clear() }
    }}>
    <div className="league-find-row">
      <div className="league-find-input">
        <Search size={17} aria-hidden />
        <input ref={input} type="text" inputMode="search" enterKeyHint="search" autoComplete="off"
          aria-label={label} placeholder={label} value={query} onChange={e => search(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (matches.length) jump(matches[0].target)
            }
          }} />
        {query && <button type="button" aria-label={m.clear} onClick={clear}><X size={16} aria-hidden /></button>}
      </div>
      {!query && children && <button type="button" aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>
        {m.browse}<ChevronDown size={16} aria-hidden />
      </button>}
      {!query && mine && <button type="button" onClick={() => jump(scope()?.querySelector('[data-find-team][data-you=true],[data-find-team][data-viewer=true]'))}>{m.mine}<ArrowDown size={15} aria-hidden /></button>}
      {!query && line && <button type="button" onClick={() => jump(scope()?.querySelector('[data-find-cut]'))}>{m.line}<ArrowDown size={15} aria-hidden /></button>}
    </div>
    {browsing && <div className="league-find-sections" onClick={e => {
      if ((e.target as Element).closest('a')) setBrowsing(false)
    }}>{children}</div>}
    <div role="status" className="league-find-count">{query.trim() ? matches.length ? m.results(matches.length) : m.empty : ''}</div>
    {query.trim() && matches.length > 0 && <div className="league-find-results">
      {matches.map(({name,group,target},i) => <button type="button" key={i} onClick={() => jump(target)}>
        <span>{name}{group && <small>{group}</small>}</span><ArrowDown size={16} aria-hidden />
      </button>)}
    </div>}
  </div>
}
