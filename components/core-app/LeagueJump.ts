/** Bring a section into view for the reader: open every fold around it, focus it, scroll to it. */
export function openTarget(target: HTMLElement) {
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true
  }
  const focus = target instanceof HTMLDetailsElement ? target.querySelector('summary') ?? target : target
  if (focus === target) focus.tabIndex = -1
  focus.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start' })
}
