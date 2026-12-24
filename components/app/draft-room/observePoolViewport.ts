/** Use the virtual table's initial viewport until the browser finishes layout.
 * Reading offsetHeight synchronously at mount forces the whole room to lay out.
 */
export function observePoolViewport(
  { scrollElement, targetWindow }: { scrollElement: HTMLElement | null; targetWindow: Window | null },
  update: (rect: { width: number; height: number }) => void,
) {
  if (!scrollElement || !targetWindow) return
  const Observer = (targetWindow as Window & typeof globalThis).ResizeObserver
  const measure = () => update({ width: scrollElement.offsetWidth, height: scrollElement.offsetHeight })
  if (!Observer) {
    measure()
    targetWindow.addEventListener('resize', measure)
    return () => targetWindow.removeEventListener('resize', measure)
  }
  const observer = new Observer(([entry]) => {
    const box = entry?.borderBoxSize?.[0]
    if (!box) return measure()
    update({ width: Math.round(box.inlineSize), height: Math.round(box.blockSize) })
  })
  observer.observe(scrollElement, { box: 'border-box' })
  return () => observer.disconnect()
}
