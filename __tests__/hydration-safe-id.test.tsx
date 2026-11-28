/**
 * Element ids must not differ between the server HTML and the first client render. Plain `useId()`
 * did, intermittently: React drops a "forked" flag when a lazily loaded client component suspends
 * during hydration, so the client's ids lose bits the server's have (hooks/useHydrationSafeId.ts).
 *
 * The test fakes that drift with a tree whose fork shape differs while the DOM stays identical:
 * the server renders `[null, <Probe/>]` (Probe is a forked child), the client renders `<Probe/>`
 * alone. The positive control shows plain `useId()` mismatches under that drift, so the hook's
 * clean pass means something.
 */
import React, { useId } from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { act } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { buffSvg, buffUid } from '@/lib/survivor/buffSvg'

function SafeProbe() {
  const id = useHydrationSafeId()
  return (
    <>
      <button type="button" aria-controls={id} aria-describedby={idPart(id, 'desc')} data-testid="toggle">Filters</button>
      <div id={id} data-testid="region" />
      <p id={idPart(id, 'desc')} data-testid="desc" />
    </>
  )
}

function FallbackProbe() {
  const name = useHydrationSafeId('pool')
  return <input type="radio" name={name} data-testid="radio" />
}

function PlainProbe() {
  const id = useId()
  return <div id={id} data-testid="region" />
}

/** Same DOM, different fork shape: the server's Probe is child 1 of 2, the client's is the only child. */
function serverTree(Probe: React.ComponentType) {
  return <div>{[null, <Probe key="p" />]}</div>
}
function clientTree(Probe: React.ComponentType) {
  return <div><Probe /></div>
}

async function hydrate(Probe: React.ComponentType) {
  const html = renderToString(serverTree(Probe))
  const container = document.createElement('div')
  container.innerHTML = html
  document.body.appendChild(container)
  const errors: string[] = []
  const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '))
  })
  let root: ReturnType<typeof hydrateRoot> | undefined
  await act(async () => {
    root = hydrateRoot(container, clientTree(Probe), { onRecoverableError: (e) => errors.push(String(e)) })
  })
  spy.mockRestore()
  return { html, container, errors, unmount: () => act(() => root?.unmount()) }
}

const mismatches = (errors: string[]) => errors.filter((e) => /hydrat|didn't match/i.test(e))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('useHydrationSafeId', () => {
  it('positive control: plain useId() mismatches when the fork shape drifts', async () => {
    const { errors, unmount } = await hydrate(PlainProbe)
    expect(mismatches(errors).length).toBeGreaterThan(0)
    await unmount()
  })

  it('renders no id on the first render, so server and client agree', () => {
    const html = renderToString(serverTree(SafeProbe))
    expect(html).not.toMatch(/\sid="/)
    expect(html).not.toMatch(/aria-(controls|describedby)="/)
    expect(html).not.toContain('undefined')
  })

  it('hydrates without a mismatch under the same drift, then links the pair after mount', async () => {
    const { errors, container, unmount } = await hydrate(SafeProbe)
    expect(mismatches(errors)).toEqual([])
    const toggle = container.querySelector('[data-testid="toggle"]')!
    const region = container.querySelector('[data-testid="region"]')!
    const desc = container.querySelector('[data-testid="desc"]')!
    expect(region.id).toMatch(/\S/)
    expect(toggle.getAttribute('aria-controls')).toBe(region.id)
    expect(desc.id).toBe(`${region.id}-desc`)
    expect(toggle.getAttribute('aria-describedby')).toBe(desc.id)
    await unmount()
  })

  it('renders the fallback first, where an attribute must exist on first paint', async () => {
    expect(renderToString(serverTree(FallbackProbe))).toContain('name="pool"')
    const { errors, container, unmount } = await hydrate(FallbackProbe)
    expect(mismatches(errors)).toEqual([])
    const name = container.querySelector('[data-testid="radio"]')!.getAttribute('name')
    expect(name).toMatch(/\S/)
    expect(name).not.toBe('pool')
    await unmount()
  })
})

describe('idPart', () => {
  it('suffixes a base and stays undefined without one', () => {
    expect(idPart('_R_1_', 'label')).toBe('_R_1_-label')
    expect(idPart(undefined, 'label')).toBeUndefined()
  })
})

describe('buffUid', () => {
  it('is the same for the same colours and differs for different ones', () => {
    expect(buffUid('#AA0000', '#00bb00')).toBe(buffUid('#aa0000', '#00BB00'))
    expect(buffUid('#aa0000', '#00bb00')).not.toBe(buffUid('#aa0000', '#0000cc'))
  })
  it('is an id buffSvg accepts, also for colours it falls back on', () => {
    expect(() => buffSvg('#aa0000', '#00bb00', buffUid('#aa0000', '#00bb00'))).not.toThrow()
    expect(() => buffSvg('red', '', buffUid('red', ''))).not.toThrow()
  })
})

describe('no direct useId() in app source', () => {
  // A source check, anchored to code: comment lines may name `useId()` to explain why it is not used.
  const root = resolve(__dirname, '..')
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) return name === 'node_modules' || name === '__tests__' ? [] : walk(full)
      return /\.(tsx?|jsx?)$/.test(name) && !/\.(test|spec)\./.test(name) ? [full] : []
    })
  const files = ['app', 'components', 'lib', 'hooks']
    .flatMap((d) => walk(join(root, d)))
    .filter((f) => !f.endsWith(join('hooks', 'useHydrationSafeId.ts')))
  const offenders = files.filter((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /\buseId\b/.test(line)),
  )
  it('scans a real tree', () => {
    expect(files.length).toBeGreaterThan(1000)
  })
  it('finds none', () => {
    expect(offenders.map((f) => relative(root, f))).toEqual([])
  })
})
