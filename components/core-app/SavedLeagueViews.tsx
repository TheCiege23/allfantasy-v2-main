'use client'

import { useRef, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import {
  clearLeagueFilters, maxSavedViews, maxViewName, snapshotFilters, viewName,
  type LeagueFilters, type LeagueView,
} from '@/lib/core-app/leagueView'
import './saved-league-views.css'

const messages = defineMessages({
  en: {
    views: 'Saved views', all: 'All leagues', playoffs: 'Playoff Contenders', needs: 'Needs Attention',
    commissioner: 'Leagues I Run', name: 'Name this view', save: 'Save', cancel: 'Cancel', remove: 'Remove',
    duplicate: 'Choose a different name.', limit: 'Remove a view to save another.',
    hint: 'Save your filters and layout. Searches stay temporary.',
    none: 'No leagues need attention right now.', race: 'No confirmed contenders right now.',
  },
  es: {
    views: 'Vistas guardadas', all: 'Todas las ligas', playoffs: 'En la lucha por el título', needs: 'Requieren atención',
    commissioner: 'Ligas que administro', name: 'Nombre de la vista', save: 'Guardar', cancel: 'Cancelar', remove: 'Eliminar',
    duplicate: 'Elige otro nombre.', limit: 'Elimina una vista para guardar otra.',
    hint: 'Guarda los filtros y el diseño. Las búsquedas son temporales.',
    none: 'Ninguna liga requiere atención ahora.', race: 'No hay contendientes confirmados por ahora.',
  },
})

type Props = {
  view: LeagueView
  update: (patch: Partial<LeagueView>) => void
  apply?: (filters: LeagueFilters) => void
  commissioner: number
  needs: number
  contenders: number
}

export function SavedLeagueViews({ view, update, apply, commissioner, needs, contenders }: Props) {
  const m = useMessages(messages)
  const root = useRef<HTMLDetailsElement>(null)
  const [draft, setDraft] = useState('')
  const [removing, setRemoving] = useState('')
  const name = viewName(draft)
  const base = { ...snapshotFilters(view), ...clearLeagueFilters }
  const presets = [
    { label: m.all, filters: base },
    { label: m.playoffs, filters: { ...base, playoffs: 'active' as const }, count: contenders },
    { label: m.needs, filters: { ...base, rail: 'needs' as const }, count: needs },
    ...(commissioner ? [{ label: m.commissioner, filters: { ...base, rail: 'commissioner' as const }, count: commissioner }] : []),
  ]
  const duplicate = [...presets.map(p => p.label), m.commissioner, ...view.savedViews.map(v => v.name)]
    .some(label => label.toLowerCase() === name.toLowerCase())
  const personal = view.savedViews.filter(v => commissioner || v.filters.rail !== 'commissioner')
  const matches = (filters: LeagueFilters) =>
    (Object.keys(filters) as (keyof LeagueFilters)[]).every(key => filters[key] === view[key])
  const selectedPersonal = personal.find(v => matches(v.filters))?.name
  const selected = selectedPersonal ??
    presets.slice(1).find(p => matches(p.filters))?.label

  function close() {
    if (!root.current) return
    root.current.open = false
    root.current.querySelector('summary')?.focus()
    setRemoving('')
    setDraft('')
  }
  function choose(filters: LeagueFilters) {
    if (apply) apply(filters)
    else update(filters)
    close()
  }
  function save() {
    if (!name || duplicate || view.savedViews.length >= maxSavedViews) return
    update({ savedViews: [...view.savedViews, { name, filters: snapshotFilters(view) }] })
    close()
  }

  return <>
  <details className="af-saved-views" ref={root}
    onToggle={e => { if (!e.currentTarget.open) setRemoving('') }}
    onKeyDown={e => {
      if (e.key === 'Escape' && root.current?.open) {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }}>
    <summary aria-label={selected ? m.views + ' · ' + selected : m.views}>
      <svg width="15" height="17" viewBox="0 0 16 18" aria-hidden="true">
        <path d="M3 2h10v14l-5-3.5L3 16Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" fill={selected ? 'currentColor' : 'none'} />
      </svg>
      <span>{selected ?? m.views}</span><span aria-hidden="true">⌄</span>
    </summary>
    <div className="af-saved-list">
      {presets.map(({ label, filters, count }) => (
        <button key={label} type="button" aria-pressed={matches(filters) && !selectedPersonal}
          onClick={() => choose(filters)}>
          <span>{label}</span>{count != null && <b>{count}</b>}
        </button>
      ))}
      {personal.map(item => <div className="af-saved-item" key={item.name}>
        {removing === item.name ? <>
          <button type="button" onClick={() => {
            update({ savedViews: view.savedViews.filter(v => v.name !== item.name) })
            setRemoving('')
            root.current?.querySelector('summary')?.focus()
          }}>{m.remove} “{item.name}”</button>
          <button type="button" onClick={() => setRemoving('')}>{m.cancel}</button>
        </> : <>
          <button type="button" aria-pressed={selectedPersonal === item.name} onClick={() => choose(item.filters)}>{item.name}</button>
          <button type="button" aria-label={m.remove + ' ' + item.name} onClick={() => setRemoving(item.name)}>×</button>
        </>}
      </div>)}
      {view.savedViews.length < maxSavedViews ? <>
        <small>{m.hint}</small>
        <div className="af-saved-item">
          <input type="text" autoComplete="off" maxLength={maxViewName} value={draft}
            placeholder={m.name} aria-label={m.name} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              e.stopPropagation()
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() }
              if (e.key === 'Escape') { e.preventDefault(); close() }
            }} />
          <button type="button" disabled={!name || duplicate} onClick={save}>{m.save}</button>
        </div>
        {duplicate && <small role="status">{m.duplicate}</small>}
      </> : <small>{m.limit}</small>}
    </div>
  </details>
    {view.rail === 'needs' && needs === 0 && <small role="status">{m.none}</small>}
    {view.playoffs === 'active' && contenders === 0 && <small role="status">{m.race}</small>}
  </>
}
