export type ChartExportCell = string | number
export type ChartImageLayout = 'history' | 'activity' | 'rotisserie' | 'comparison'

type ChartPaint = Pick<CanvasRenderingContext2D, 'fillStyle' | 'font' | 'fillRect' | 'fillText'>
type ChartRows = readonly (readonly ChartExportCell[])[]

/** Draw the same measured values for chat images and editable vector graphics. */
function paintCommissionerChart(title: string, layout: ChartImageLayout, rows: ChartRows, surface: (width: number, height: number) => ChartPaint) {
  const matrix = layout === 'activity' || layout === 'rotisserie'
  const data = rows.slice(layout === 'history' ? 1 : 2)
  const weeks = layout === 'activity'
    ? [...new Set(data.map((row) => String(row[1])))].sort()
    : []
  const managers: { name: string; recorded: Map<string, { value: number; known: boolean }> }[] = []
  if (weeks.length) data.forEach(([manager, week, state, days], index) => {
    if (index % weeks.length === 0) managers.push({ name: String(manager), recorded: new Map() })
    const known = state !== 'unverified' && state !== 'stale'
    managers.at(-1)!.recorded.set(String(week), { value: String(days).trim().split(/\s+/).filter(Boolean).length, known })
  })

  const columnCount = layout === 'rotisserie' ? rows[1]?.length ?? 0 : weeks.length + 1
  const width = matrix ? Math.max(780, 240 + (columnCount - 1) * 78) : 760
  const count = layout === 'activity' ? managers.length : data.length
  const height = Math.max(240, 114 + count * 34)
  const ctx = surface(width, height)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#182947'
  ctx.font = '26px Anton, Impact, sans-serif'
  ctx.fillText(title, 26, 38, width - 52)
  ctx.font = '14px Archivo, sans-serif'
  ctx.fillStyle = '#475c78'
  const description = layout === 'history' ? 'Measured health scores · UTC'
    : rows[0]?.join(' · ') ?? ''
  ctx.fillText(description, 26, 65, width - 52)

  if (matrix) {
    const labels = layout === 'activity' ? [rows[1]?.[0] ?? 'Manager', ...weeks.map((week) => week.slice(5))] : rows[1] ?? []
    const chartRows = layout === 'activity'
      ? managers.map(({ name, recorded }) => [name, ...weeks.map((week) => {
        const entry = recorded.get(week)
        return entry?.known ? entry.value : '—'
      })])
      : data
    const span = (width - 52 - 188) / Math.max(1, labels.length - 1)
    const x = (i: number) => i === 0 ? 26 : 214 + (i - 1) * span
    ctx.fillStyle = '#182947'
    ctx.font = 'bold 14px Archivo, sans-serif'
    labels.forEach((label, i) => ctx.fillText(String(label), x(i), 94, i === 0 ? 176 : span - 4))
    chartRows.forEach((row, index) => {
      const y = 106 + index * 34
      ctx.font = '14px Archivo, sans-serif'
      ctx.fillStyle = '#f4f7fb'
      ctx.fillRect(22, y, width - 44, 31)
      row.forEach((value, i) => {
        if (i > 0 && typeof value === 'number' && value > 0) {
          ctx.fillStyle = '#d5e2ff'
          ctx.fillRect(x(i) - 4, y + 2, span - 4, 27)
        }
        ctx.fillStyle = '#182947'
        ctx.fillText(String(value), x(i), y + 21, i === 0 ? 172 : span - 7)
      })
    })
  } else {
    const max = layout === 'history' ? 100 : Math.max(1, ...data.map((row) => Number(row[1]) || 0))
    data.forEach(([label, value], index) => {
      const y = 91 + index * 34
      ctx.font = '14px Archivo, sans-serif'
      ctx.fillStyle = '#182947'
      ctx.fillText(String(label), 26, y + 18, 190)
      const n = Number(value) || 0
      ctx.fillStyle = '#e6edf7'
      ctx.fillRect(230, y + 7, 390, 12)
      ctx.fillStyle = index % 2 && layout === 'comparison' ? '#087d72' : '#4375dc'
      ctx.fillRect(230, y + 7, 390 * Math.max(0, n) / max, 12)
      ctx.fillStyle = '#182947'
      ctx.fillText(String(value), 635, y + 18)
    })
  }
}


export function renderCommissionerChartImage(title: string, layout: ChartImageLayout, rows: ChartRows) {
  const canvas = document.createElement('canvas')
  paintCommissionerChart(title, layout, rows, (width, height) => {
    canvas.width = width * 2
    canvas.height = height * 2
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Chart image unavailable')
    ctx.scale(2, 2)
    return ctx
  })
  return canvas
}

export function renderCommissionerChartSvg(title: string, layout: ChartImageLayout, rows: ChartRows) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const caption = document.createElementNS(ns, 'title')
  caption.textContent = title
  svg.append(caption)
  paintCommissionerChart(title, layout, rows, (width, height) => {
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))
    svg.setAttribute('viewBox', [0, 0, width, height].join(' '))
    function add(tag: 'rect' | 'text', attributes: Record<string, string | number>) {
      const node = document.createElementNS(ns, tag)
      Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)))
      svg.append(node)
      return node
    }
    return {
      fillStyle: '#182947',
      font: '14px Archivo, sans-serif',
      fillRect(x, y, width, height) {
        add('rect', { x, y, width, height, fill: String(this.fillStyle) })
      },
      fillText(content, x, y, maxWidth) {
        const size = Number.parseInt(this.font.match(/\d+/)?.[0] ?? '14', 10)
        const text = add('text', { x, y, fill: String(this.fillStyle), 'font-family': this.font.includes('Anton') ? 'Anton, Impact, sans-serif' : 'Archivo, sans-serif', 'font-size': size,
          'font-weight': this.font.startsWith('bold') ? 'bold' : 'normal' })
        text.textContent = content
        if (maxWidth && content.length * size * .61 > maxWidth) {
          text.setAttribute('textLength', String(maxWidth))
          text.setAttribute('lengthAdjust', 'spacingAndGlyphs')
        }
      },
    }
  })
  return new XMLSerializer().serializeToString(svg)
}

/** Export the displayed plot with its default light palette and a slide-friendly caption. */
export function renderVisibleChartSvg(title: string, plot: SVGSVGElement) {
  const ns = 'http://www.w3.org/2000/svg'
  const width = Number(plot.getAttribute('width'))
  const height = Number(plot.getAttribute('height'))
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height + 44))
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + (height + 44))
  const background = document.createElementNS(ns, 'rect')
  background.setAttribute('width', '100%')
  background.setAttribute('height', '100%')
  background.setAttribute('fill', '#ffffff')
  const label = document.createElementNS(ns, 'text')
  label.setAttribute('x', '16')
  label.setAttribute('y', '30')
  label.setAttribute('fill', '#172b46')
  label.setAttribute('font-family', 'Anton, Impact, sans-serif')
  label.setAttribute('font-size', '19')
  label.setAttribute('font-weight', '400')
  label.textContent = title
  const chart = plot.cloneNode(true) as SVGSVGElement
  chart.setAttribute('y', '44')
  // Presentation programs can import ordinary SVG fill and stroke values.
  chart.querySelectorAll('[fill], [stroke]').forEach((node) => {
    for (const attribute of ['fill', 'stroke']) {
      const fallback = node.getAttribute(attribute)?.match(/^var\(--af-ch-plot-[a-z]+, (#[0-9a-f]{6})\)$/i)?.[1]
      if (fallback) node.setAttribute(attribute, fallback)
    }
  })
  chart.querySelectorAll('[tabindex]').forEach((node) => {
    node.removeAttribute('tabindex')
    node.removeAttribute('role')
  })
  svg.append(background, label, chart)
  return new XMLSerializer().serializeToString(svg)
}

export async function rasterizeChartSvg(svg: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const picture = new Image()
    picture.src = url
    await picture.decode()
    const canvas = document.createElement('canvas')
    canvas.width = picture.naturalWidth * 2
    canvas.height = picture.naturalHeight * 2
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Chart image unavailable')
    context.drawImage(picture, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}
