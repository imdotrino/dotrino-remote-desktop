/**
 * winbar.js — los botones de la ventana: mover, minimizar, maximizar o restaurar, y cerrar.
 *
 * Van en una franja fija sobre el escritorio y no dibujados en cada ventana: el escritorio se ve
 * escalado, y un botón de ventana pintado a su tamaño no llega a los 44 px que pide un dedo. Aquí
 * miden lo mismo con cualquier zoom, están siempre en el mismo sitio y no tapan nada de la app.
 *
 * Lo que la ventana no permite (`can`, agent/wm.js) se ve apagado, no se esconde.
 */

/** @typedef {import('../agent/scene.js').Win} Win */
/** @typedef {import('./types').Rect} Rect */
/** @typedef {import('../agent/scene.js').WindowOp} WindowOp */

const NS = 'http://www.w3.org/2000/svg'
/** Lo que se mueve la ventana con cada flecha del teclado, en píxeles de la máquina. */
const STEP = 20

/** Los dibujos, en una caja de 24. */
const ICONS = {
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  minimize: 'M5 18h14',
  maximize: 'M5 5h14v14H5z',
  restore: 'M8 8V4h12v12h-4M4 8h12v12H4z',
  close: 'M6 6l12 12M18 6L6 18'
}
/** @param {keyof typeof ICONS} name */
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`

/**
 * @param {object} o
 * @param {HTMLElement} o.bar     la franja, vacía
 * @param {HTMLElement} o.stage   donde se ve el escritorio
 * @param {SVGSVGElement} o.svg   el escritorio, en píxeles de la máquina
 * @param {(k: string, ...a: (string | number)[]) => string} o.t
 * @param {(id: number) => Rect | null} o.rectOf
 * @param {(x: number, y: number) => { x: number, y: number } | null} o.toScreen
 * @param {(id: number, op: WindowOp, to?: { x: number, y: number }) => void} o.order
 * @returns {{ show: (win: Win | null) => void }}  `null`: no hay ventana a la que dar órdenes
 */
export function makeWindowBar ({ bar, stage, svg, t, rectOf, toScreen, order }) {
  /** @type {Win | null} */
  let win = null
  bar.innerHTML = `<span class="wtitle" data-testid="win-title"><b></b><small hidden></small></span>${/** @type {const} */ (['move', 'minimize', 'maximize', 'close']).map((k) =>
    `<button class="wbtn" data-op="${k}" data-testid="win-${k}">${icon(k)}</button>`).join('')}`
  const title = /** @type {HTMLElement} */ (bar.querySelector('.wtitle'))
  const [name, note] = /** @type {HTMLElement[]} */ ([...title.children])
  /** @param {string} k */
  const button = (k) => /** @type {HTMLButtonElement} */ (bar.querySelector(`[data-op=${k}]`))
  const [move, minimize, size, close] = ['move', 'minimize', 'maximize', 'close'].map(button)
  /** @param {HTMLButtonElement} b @param {string} text */
  const label = (b, text) => { b.title = text; b.setAttribute('aria-label', text) }

  // MOVER: mientras dura, una capa recoge el dedo (o las flechas) y se ve el contorno de dónde va a
  // quedar. La ventana se mueve una vez, al soltar: mandar cada paso la haría ir a saltos.
  const layer = document.createElement('div')
  layer.className = 'movelayer'; layer.tabIndex = 0; layer.hidden = true
  layer.dataset.testid = 'win-move-layer'
  layer.setAttribute('role', 'application')
  stage.appendChild(layer)
  const ghost = document.createElementNS(NS, 'rect')
  ghost.setAttribute('class', 'ghost')
  /** @type {{ id: number, r: Rect, dx: number, dy: number } | null} */
  let moving = null
  /** @type {{ x: number, y: number } | null} de dónde se cogió, en píxeles de la máquina */
  let grip = null

  const place = () => {
    if (!moving) return
    const { r, dx, dy } = moving
    for (const [k, v] of Object.entries({ x: r.x + dx, y: r.y + dy, width: r.w, height: r.h })) ghost.setAttribute(k, String(v))
  }
  /** @param {boolean} send */
  const endMove = (send) => {
    const m = moving
    moving = null; grip = null
    layer.hidden = true; ghost.remove()
    move.setAttribute('aria-pressed', 'false')
    if (m && send && (m.dx || m.dy)) order(m.id, 'move', { x: Math.round(m.r.x + m.dx), y: Math.round(m.r.y + m.dy) })
  }
  const startMove = () => {
    const r = win && rectOf(win.id)
    if (!win || !r) return
    moving = { id: win.id, r, dx: 0, dy: 0 }
    svg.appendChild(ghost); place()
    layer.textContent = t('move_hint')
    layer.setAttribute('aria-label', t('move_hint'))
    layer.hidden = false
    move.setAttribute('aria-pressed', 'true')
    layer.focus({ preventScroll: true })
  }
  layer.addEventListener('pointerdown', (e) => {
    grip = toScreen(e.clientX, e.clientY)
    try { layer.setPointerCapture(e.pointerId) } catch {}
  })
  layer.addEventListener('pointermove', (e) => {
    const p = grip && toScreen(e.clientX, e.clientY)
    if (!p || !grip || !moving) return
    moving.dx = p.x - grip.x; moving.dy = p.y - grip.y
    place()
  })
  // Un toque sin arrastrar no la mueve: es que se quería salir.
  layer.addEventListener('pointerup', () => endMove(true))
  layer.addEventListener('pointercancel', () => endMove(false))
  // El escenario usa estos mismos dedos para desplazar la vista: aquí no le llegan.
  for (const ev of ['touchstart', 'touchmove', 'touchend']) layer.addEventListener(ev, (e) => { e.stopPropagation(); e.preventDefault() }, { passive: false })
  layer.addEventListener('keydown', (e) => {
    if (!moving) return
    const d = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key]
    if (d) { moving.dx += d[0]; moving.dy += d[1]; place() } else if (e.key === 'Enter') endMove(true)
    else if (e.key === 'Escape') endMove(false)
    else return
    e.preventDefault()
  })

  move.addEventListener('click', () => { if (moving) endMove(false); else startMove() })
  for (const b of [minimize, size, close]) {
    b.addEventListener('click', () => { endMove(false); if (win) order(win.id, /** @type {WindowOp} */ (b.dataset.op)) })
  }

  /** @param {Win | null} next */
  function show (next) {
    if (moving && moving.id !== next?.id) endMove(false)
    win = next
    name.textContent = next ? next.name : t('win_none')
    note.textContent = t('win_modal')
    note.hidden = !next?.modal
    title.title = next?.name || ''
    const can = next?.can || []
    const op = next?.max ? 'restore' : 'maximize'
    if (size.dataset.op !== op) { size.dataset.op = op; size.dataset.testid = `win-${op}`; size.innerHTML = icon(op) }
    for (const b of [move, minimize, size, close]) label(b, t(`win_${b.dataset.op}`))
    move.disabled = !can.includes('move')
    minimize.disabled = !can.includes('minimize')
    // Volver a su tamaño se puede siempre que esté maximizada.
    size.disabled = !next?.max && !can.includes('maximize')
    close.disabled = !can.includes('close')
  }
  show(null)
  return { show }
}
