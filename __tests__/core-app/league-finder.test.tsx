import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LeagueFinder } from '@/components/core-app/LeagueFinder'

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1 })
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('jumps to the team or cut without filtering out rivals', async () => {
  render(<div data-find-scope="">
    <LeagueFinder mode="teams" mine line />
    <div data-find-team="Café North" data-you="true">West</div>
    <div data-find-team="South" data-find-cut="true">East</div>
  </div>)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, {target:{value:'north cafe'}})
  fireEvent.keyDown(input, {key:'Enter'})
  await waitFor(() => expect(screen.getByText('West')).toHaveFocus())
  expect(input).toHaveValue('')
  fireEvent.click(screen.getByText('Playoff line'))
  expect(screen.getByText('East')).toHaveFocus()
  fireEvent.click(screen.getByText('My team'))
  expect(screen.getByText('West')).toHaveFocus()
})
it('finds a setting by section and label without activating its editor', () => {
  const edit = vi.fn()
  render(<div data-find-scope=""><LeagueFinder mode="settings" tab="League Setup" />
    <section className="af-lsh-card"><details>
      <summary className="af-lsh-card-head"><h2>Draft</h2></summary>
      <button className="af-lsh-row" onClick={edit}><span className="af-lsh-row-copy"><span>Order</span></span></button>
    </details></section>
  </div>)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, {target:{value:'draft order'}})
  fireEvent.keyDown(input, {key:'Enter'})
  expect(screen.getByText('Order').closest('details')).toHaveAttribute('open')
  expect(edit).not.toHaveBeenCalled()
})
it('keeps results within the current view and clears a missing search with Escape', () => {
  render(<><div data-find-scope=""><LeagueFinder mode="tools" /></div>
    <span className="af-ch-fold-title">Waiver oversight</span></>)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, {target:{value:'waiver'}})
  expect(screen.getByRole('status')).toHaveTextContent('No matches')
  fireEvent.keyDown(input, {key:'Escape'})
  expect(input).toHaveValue('')
  expect(input).toHaveFocus()
})
it('opens the right commissioner tool without changing other folds', () => {
  render(<div data-find-scope=""><LeagueFinder mode="tools" />
    <details className="af-ch-fold"><summary><span className="af-ch-fold-title">Trade review</span></summary></details>
    <details className="af-ch-fold"><summary><span className="af-ch-fold-title">Reports</span></summary></details>
  </div>)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, {target:{value:'trade'}})
  fireEvent.click(screen.getByRole('button', {name:'Trade review'}))
  expect(screen.getByText('Trade review').closest('details')).toHaveAttribute('open')
  expect(screen.getByText('Reports').closest('details')).not.toHaveAttribute('open')
})
it('asks the native hub to reveal the door without saving a new preference', () => {
  const reveal = vi.fn()
  render(<div data-find-scope=""><LeagueFinder mode="tools" onDoor={reveal} />
    <details className="af-lsh-door" data-door="managers"><summary className="af-lsh-door-head"><span>Managers</span></summary></details>
  </div>)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, {target:{value:'manager'}})
  fireEvent.keyDown(input, {key:'Enter'})
  expect(reveal).toHaveBeenCalledWith('managers')
  expect(screen.getByText('Managers').closest('details')).not.toHaveAttribute('open')
})

it('finds a tool by its row inside a closed door, and opens that door', () => {
  const reveal = vi.fn(), open = vi.fn()
  render(<div data-find-scope=""><LeagueFinder mode="tools" onDoor={reveal} />
    <details className="af-lsh-door" data-door="rules"><summary className="af-lsh-door-head"><span>Rules and settings</span></summary>
      <button className="af-lsh-row af-lsh-nav" onClick={open}><span className="af-lsh-row-copy"><span>League skin</span><span>Pick the look</span></span></button>
    </details>
  </div>)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, {target:{value:'skin'}})
  expect(screen.getByRole('status')).toHaveTextContent('1 match')
  fireEvent.keyDown(input, {key:'Enter'})
  expect(reveal).toHaveBeenCalledWith('rules')
  expect(open).not.toHaveBeenCalled()
})

it('keeps commissioner section links available without competing with search results', () => {
  render(<LeagueFinder mode="tools"><a href="#weekly">Weekly</a></LeagueFinder>)
  const toggle = screen.getByText('Browse sections')
  fireEvent.click(toggle)
  expect(screen.getByText('Weekly')).toHaveAttribute('href', '#weekly')
  fireEvent.change(screen.getByRole('textbox'), {target:{value:'draft'}})
  expect(screen.queryByText('Weekly')).toBeNull()
  fireEvent.keyDown(screen.getByRole('textbox'), {key:'Escape'})
  expect(screen.getByText('Browse sections')).toHaveAttribute('aria-expanded', 'false')
})
