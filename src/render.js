/**
 * render.js — dibuja la escena (los nodos de accesibilidad del agente) en SVG.
 *
 * No es una foto de la pantalla: es un ESQUEMA funcional. Cada nodo es una caja en su sitio con
 * su texto. La letra (tamaño, familia, grosor y color) es la de la app cuando la app la dice
 * (`f`, agent/text.js); lo demás lo pone el tema del ecosistema (`--dt-*`). Un
 * HUECO (lo que es píxeles: un lienzo, un vídeo, una app sin accesibilidad) sale rayado con su
 * nombre, para que se vea que ahí hay algo.
 *
 * Mantiene un elemento por nodo y solo toca los que cambian: un parche de un texto no repinta
 * la pantalla.
 */

import { kindOf, labelOf } from '../agent/roles.js'
import { contrast } from '../agent/text.js'

/** @typedef {import('../agent/atspi.js').Node} Node */
/** @typedef {import('../agent/atspi.js').Font} Font */
/** @typedef {import('../agent/scene.js').Scene} Scene */
/** @typedef {import('./types').Rect} Rect */
/**
 * @typedef {object} View
 * @property {(scene: Scene, changed?: Set<number> | null, reordered?: boolean) => void} show
 * @property {(rect: Rect | null, win?: number | null) => void} look
 * @property {(clientX: number, clientY: number) => { x: number, y: number } | null} toScreen
 * @property {(id: number) => number} ownerOf
 * @property {SVGGElement} overlay
 * @property {Rect | null} focus
 */

const NS = 'http://www.w3.org/2000/svg'

/** @param {string} tag @param {Record<string, string | number>} [attrs] */
function make (tag, attrs = {}) {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}

/** Lo que ocupa cada familia en la letra que pone style.css. */
const FAMILIES = { n: 'Quicksand, sans-serif', m: 'monospace', s: 'serif' }
/** @type {CanvasRenderingContext2D | null | undefined} */
let ruler
/** Cuánto mide un texto, en px. @param {string} s @param {number} fs @param {Font} f */
function widthOf (s, fs, f) {
  if (ruler === undefined) ruler = document.createElement('canvas').getContext('2d')
  if (!ruler) return s.length * fs * 0.56
  ruler.font = `${f.b ? 700 : 400} ${fs}px ${FAMILIES[f.k || 'n']}`
  return ruler.measureText(s).width
}

/**
 * Escribe un texto en `e` para que quepa en `w` px. La letra de aquí no es la misma que la de la
 * máquina: si se pasa poco, se aprieta (no se pierde ni una letra); si se pasa mucho, se corta.
 * @param {SVGElement} e @param {string} s @param {number} w @param {number} fs @param {Font} f
 */
function write (e, s, w, fs, f) {
  const wide = widthOf(s, fs, f)
  let text = s
  if (wide > w * 1.3) {
    const max = Math.floor(s.length * w / wide)
    text = max > 1 ? s.slice(0, max - 1) + '…' : ''
  } else if (wide > w && w > 0) {
    e.setAttribute('textLength', String(w)); e.setAttribute('lengthAdjust', 'spacingAndGlyphs')
  }
  e.textContent = text
}

/** El contraste con el que se lee un texto normal (WCAG AA). */
const READABLE = 4.5
/**
 * El color de la app, o el más parecido que se lee sobre ese fondo.
 * @param {string} c @param {string} g  «rrggbb»
 */
export function readable (c, g) {
  if (contrast(c, g) >= READABLE) return c
  const end = contrast('000000', g) > contrast('ffffff', g) ? 0 : 255
  const rgb = (/** @type {number} */ k) => [0, 2, 4].map((i) => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(v + (end - v) * k).toString(16).padStart(2, '0') }).join('')
  for (let k = 0.1; k < 1; k += 0.1) if (contrast(rgb(k), g) >= READABLE) return rgb(k)
  return rgb(1)
}

/** Las tabulaciones, en espacios: el SVG las pinta como uno solo. @param {string} s */
const untab = (s) => { let out = ''; for (const ch of s) out += ch === '\t' ? ' '.repeat(8 - out.length % 8) : ch; return out }

/**
 * Lo que se pinta de UN nodo, como un `<g>` nuevo.
 * @param {Node} n
 * @param {{ noView: string }} words  los textos de la interfaz que van dentro (un hueco)
 * @param {Font} [base]  la letra de su ventana
 * @returns {SVGElement}
 */
export function drawNode (n, words, base = {}) {
  const kind = kindOf(n)
  const s = n.s || ''
  const g = make('g', { class: `n ${kind}${s.includes('f') ? ' focused' : ''}${s.includes('s') ? ' selected' : ''}${s.includes('d') ? '' : ' off'}`, 'data-id': n.id })
  if (kind === 'silent') return g
  // Un menú o un botón solo tienen nombre, y de su letra no se sabe nada: la del documento que hay
  // en la ventana (grande, de ancho fijo) no es la suya. Los colores sí son los de la ventana.
  /** @type {Font} */
  const f = n.f || (n.t ? base : { c: base.c, g: base.g })
  // LOS COLORES DE LA APP solo si se sabe el fondo de la ventana: su color sobre el fondo del tema
  // podría no leerse. Si no se sabe, todo es del tema, que ya se lee en claro y en oscuro.
  const [c, bg] = [f.c || base.c, f.g || base.g]
  if (base.g && c && bg && kind !== 'hole') {
    g.classList.add('own')
    g.setAttribute('style', `color:#${readable(c, bg)};--own-bg:#${bg}`)
  }
  if (f.k) g.classList.add(f.k === 'm' ? 'mono' : 'serif')
  if (f.b) g.classList.add('bold')
  const { x, y, w, h } = n
  if (kind !== 'text' && kind !== 'heading') {
    g.appendChild(make('rect', { x, y, width: w, height: h, rx: kind === 'win' ? 8 : kind === 'btn' || kind === 'field' ? 4 : 0 }))
  }
  if (kind === 'check') {
    const b = Math.min(h - 4, 14)
    g.appendChild(make('rect', { class: 'box', x: x + 2, y: y + (h - b) / 2, width: b, height: b, rx: n.r === 'radio button' ? b / 2 : 3 }))
    if (s.includes('c')) g.appendChild(make('rect', { class: 'mark', x: x + 5, y: y + (h - b) / 2 + 3, width: b - 6, height: b - 6, rx: n.r === 'radio button' ? b / 2 : 2 }))
  }
  let label = labelOf(n)
  if (kind === 'hole') label = label ? `${label} · ${words.noView}` : words.noView
  if (!label || h < 8) return g
  const known = kind !== 'win' && kind !== 'hole' && f.z
  const fs = known ? Math.max(6, Math.min(known, n.l ? 96 : h)) : kind === 'win' ? 12 : kind === 'heading' ? Math.max(10, Math.min(18, h - 4)) : Math.max(8, Math.min(13, h - 4))
  // Un texto suelto empieza donde empieza su caja; el de un botón o un campo, un poco más adentro.
  const pad = kind === 'check' ? Math.min(h, 18) + 4 : (kind === 'text' || kind === 'heading') && f.z ? 0 : 4
  const lines = n.t && kind !== 'hole' ? n.t.split('\n') : []
  const t = make('text', { x: x + pad, 'font-size': fs })
  /** @param {string} line @param {number} lx @param {number} ly */
  const row = (line, lx, ly) => {
    if (!line.trim()) return
    const span = make('tspan', { x: lx, y: ly })
    write(span, untab(line), x + w - lx, fs, f)
    t.appendChild(span)
  }
  const at = n.l
  if (at) {
    // Cada renglón donde lo tiene la app: `y` es su centro.
    lines.forEach((line, i) => (Array.isArray(at) ? row(line, x + at[i * 2], y + at[i * 2 + 1] + fs * 0.35) : row(line, x + at.x, y + at.y + at.d * i + fs * 0.35)))
  } else if ((s.includes('m') || n.r === 'paragraph' || n.r === 'terminal') && h > fs * 2.4 && lines.length) {
    // Varios renglones de una app que no dice dónde van: uno debajo de otro.
    lines.slice(0, Math.floor((h - 4) / (fs * 1.25))).forEach((line, i) => row(line, x + pad, y + 2 + fs * (i + 1) * 1.15))
  } else {
    // La barra de título de una ventana: arriba. El resto: centrado en vertical.
    t.setAttribute('y', String(kind === 'win' ? y + fs + 4 : y + h / 2 + fs * 0.35))
    write(t, label, w - pad * 2, fs, f)
  }
  g.appendChild(t)
  return g
}

const WINDOW_BUTTON = /^(close|minimi[sz]e|maximi[sz]e|restore|cerrar|minimizar|maximizar|restaurar)( window| ventana)?$/i
/**
 * Los botones de ventana que dibuja la propia app (Chrome, Firefox, VS Code): dos o más hermanos con
 * esos nombres, en una esquina de arriba. Uno solo no: «Cerrar» puede ser de una pestaña o un aviso.
 * @param {Node[]} nodes  una ventana (el primero) y lo suyo
 * @returns {number[]}
 */
export function ownButtons (nodes) {
  const [win] = nodes
  /** @type {Map<number, number[]>} */
  const groups = new Map()
  for (const n of nodes) {
    if (kindOf(n) !== 'btn' || !WINDOW_BUTTON.test(labelOf(n)) || n.y > win.y + 60) continue
    if (n.x > win.x + 200 && n.x + n.w < win.x + win.w - 200) continue
    groups.set(n.p, [...(groups.get(n.p) || []), n.id])
  }
  return [...groups.values()].filter((g) => g.length > 1).flat()
}

/**
 * ¿La app pone algo suyo donde iría el título de la ventana? (VS Code tiene ahí el menú.)
 * @param {Node[]} nodes  una ventana (el primero) y lo suyo
 */
export function titleTaken (nodes) {
  const [win] = nodes
  const wide = 4 + widthOf(labelOf(win), 12, {})
  return nodes.some((n) => n !== win && kindOf(n) !== 'silent' && labelOf(n) && n.y < win.y + 18 && n.y + n.h > win.y && n.x < win.x + wide && n.x + n.w > win.x)
}

/**
 * La vista: un `<svg>` que se mantiene al día con la escena.
 * @param {SVGSVGElement} svg
 * @param {{ noView: string }} words
 * @returns {Readonly<View>}
 */
export function makeView (svg, words) {
  /** @type {Map<number, { g: SVGGElement, n: Node, base: Font | undefined }>} */
  const els = new Map()
  const layer = make('g', { class: 'scene' })
  // Encima de la escena: el vídeo de los huecos (video.js).
  const overlay = /** @type {SVGGElement} */ (make('g', { class: 'overlay' }))
  svg.replaceChildren(layer, overlay)
  /** @type {Rect | null} lo que se está mirando */
  let focus = null
  /** @type {number | null} la ventana que va ENCIMA de las demás (null = el orden de la máquina) */
  let top = null
  /** @type {Map<number, number>} nodo → la ventana a la que pertenece */
  let owner = new Map()
  /** @type {number[]} el orden de pintado de la escena */
  let order = []
  /**
   * La ventana elegida se pinta encima de todas: con todas dibujadas en el orden de la máquina, lo
   * que estaba delante le pintaba encima sus botones (dueño, 2026-11-16). No se esconden las
   * demás: el lienzo es el escritorio entero y se recorre con el dedo.
   * @param {boolean} [restore]  primero devolver todos al orden de la escena (cambió la elegida)
   */
  const applyTop = (restore = false) => {
    if (restore) for (const id of order) { const e = els.get(id); if (e) layer.appendChild(e.g) }
    if (top == null) return
    for (const id of order) { if (owner.get(id) === top) { const e = els.get(id); if (e) layer.appendChild(e.g) } }
  }
  let screen = { w: 1, h: 1 }

  // El lienzo es SIEMPRE el escritorio entero: mirar una ventana es hacer zoom y desplazarse a
  // ella (main.js), no recortar. Recortado, el desplazamiento chocaba con el borde de la ventana.
  const viewBox = () => {
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, screen.w)} ${Math.max(1, screen.h)}`)
  }

  /**
   * Pinta la escena. Solo crea o rehace los nodos que cambiaron (`changed`); el orden se
   * rehace si cambió. Sin `changed`, todo (una escena nueva).
   * @param {Scene} scene
   * @param {Set<number> | null} [changed]
   * @param {boolean} [reordered]
   */
  function show (scene, changed = null, reordered = true) {
    screen = scene.screen
    // De qué ventana es cada nodo: se sube por los padres hasta una de la lista de ventanas.
    const wins = new Set(scene.wins.map((w) => w.id))
    const parent = new Map(scene.nodes.map((n) => [n.id, n.p]))
    owner = new Map()
    for (const n of scene.nodes) {
      let id = n.id; let hops = 0
      while (!wins.has(id) && parent.has(id) && hops++ < 80) id = /** @type {number} */ (parent.get(id))
      owner.set(n.id, wins.has(id) ? id : -1)
    }
    order = scene.nodes.map((n) => n.id)
    const alive = new Set(order)
    for (const [id, e] of els) if (!alive.has(id)) { e.g.remove(); els.delete(id) }
    /** @type {Map<number, Node[]>} */
    const byWin = new Map()
    for (const n of scene.nodes) { const o = /** @type {number} */ (owner.get(n.id)); const l = byWin.get(o); if (l) l.push(n); else byWin.set(o, [n]) }
    for (const n of scene.nodes) {
      const had = els.get(n.id)
      // La letra de la ventana es la de todo lo suyo: si cambia, se rehace también lo que no cambió.
      const base = byWin.get(/** @type {number} */ (owner.get(n.id)))?.[0].f
      if (had && changed && !changed.has(n.id) && JSON.stringify(had.base) === JSON.stringify(base)) continue
      const g = /** @type {SVGGElement} */ (drawNode(n, words, base))
      if (had) had.g.replaceWith(g)
      els.set(n.id, { g, n, base })
    }
    // Donde hay botones de ventana arriba (winbar.js), los que dibuja la app no se repiten.
    for (const w of scene.wins) {
      const own = new Set(w.can ? ownButtons(byWin.get(w.id) || []) : [])
      const mine = byWin.get(w.id) || []
      for (const n of mine) els.get(n.id)?.g.classList.toggle('twin', own.has(n.id))
      if (mine[0]?.id === w.id) els.get(w.id)?.g.classList.toggle('untitled', !mine[0].hole && titleTaken(mine))
    }
    // Orden de pintado: el de la escena (y la elegida encima, applyTop). `append` mueve sin recrear.
    if (reordered || !changed) for (const n of scene.nodes) layer.appendChild(/** @type {{ g: SVGGElement }} */ (els.get(n.id)).g)
    else for (const n of scene.nodes) { const e = els.get(n.id); if (e && !e.g.parentNode) layer.appendChild(e.g) }
    applyTop()
    viewBox()
  }

  /**
   * Qué se mira: una ventana (va encima de las demás) o, con `null`, todo en el orden de la
   * máquina. El encuadre (zoom y desplazamiento) lo pone main.js.
   * @param {Rect | null} rect
   * @param {number | null} [win]
   */
  function look (rect, win = null) { focus = rect; const changed = win !== top; top = win; applyTop(changed); viewBox() }

  /**
   * De un punto del navegador al punto de la pantalla de la máquina.
   * @param {number} clientX @param {number} clientY
   */
  function toScreen (clientX, clientY) {
    const m = svg.getScreenCTM()
    if (!m) return null
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse())
    return { x: Math.round(p.x), y: Math.round(p.y) }
  }

  /** La ventana a la que pertenece un nodo (o -1). @param {number} id */
  const ownerOf = (id) => owner.get(id) ?? -1

  return { show, look, toScreen, ownerOf, overlay, get focus () { return focus } }
}
