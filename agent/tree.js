/**
 * tree.js — deja una ventana recién leída (atspi.js) en lo que hace falta para dibujarla: sin
 * contenedores que nadie pinta, sin el mismo texto dos veces, y con las ZONAS MUDAS marcadas.
 * Funciones puras.
 *
 * Una zona muda es un trozo grande de ventana cuyo contenido la app no publica: los nombres de
 * archivo de Thunar en la vista de iconos, el lienzo de GIMP. Dejarla en blanco era decir que ahí
 * no hay nada; como hueco (`hole: 2`), al menos se ve su imagen.
 */
import { isDrawn, isSilent, isWindowRole, labelOf } from './roles.js'

/** @typedef {import('./atspi.js').Node} Node */
/** @typedef {import('./atspi.js').Font} Font */
/** @typedef {import('./scene.js').Rect} Rect */

/** Por debajo de este lado, una zona sin contenido es un margen o un separador. */
const MIN_ZONE = 96

/** Lo que dos rectángulos tienen en común; `null` si nada. @param {Rect} a @param {Rect} b @returns {Rect | null} */
export function overlap (a, b) {
  const x = Math.max(a.x, b.x); const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x; const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 0 && h > 0 ? { x, y, w, h } : null
}
/** ¿Está `b` entero dentro de `a`? @param {Rect} a @param {Rect} b */
const inside = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h
/** ¿Está el centro de `b` dentro de `a`? @param {Rect} a @param {Rect} b */
const centred = (a, b) => { const x = b.x + b.w / 2; const y = b.y + b.h / 2; return x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h }

/** @param {Node} n */
const words = (n) => labelOf(n).replace(/\s+/g, '')

/**
 * El texto que ya dicen los hijos no se repite en el padre: un párrafo de Chrome y su texto de
 * dentro son el mismo, y salían pintados uno encima del otro.
 * @param {Node[]} nodes  padres antes que hijos
 */
function dropRepeated (nodes) {
  /** @type {Map<number, string>} lo que ya dice lo que cuelga de cada nodo */
  const said = new Map()
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    const below = said.get(n.id) || ''
    let mine = isDrawn(n) ? words(n) : ''
    if (mine && below && !isWindowRole(n.r) && below.includes(mine)) {
      delete n.n; delete n.t; delete n.l; delete n.f
      mine = ''
    }
    // Los hijos se visitan del último al primero: lo de cada uno va delante de lo que ya había.
    said.set(n.p, (mine && below ? mine : mine + below) + (said.get(n.p) || ''))
  }
}

/**
 * Marca las zonas mudas. Dentro de una página web no se buscan: ahí un bloque vacío es un bloque
 * vacío, porque el navegador publica todo su texto y dice cuáles son sus imágenes.
 * @param {Node[]} nodes @param {Rect} win
 */
function markMute (nodes, win) {
  const parents = new Set(nodes.map((n) => n.p))
  /** @type {Set<number>} */
  const web = new Set()
  for (const n of nodes) if (n.r === 'document web' || web.has(n.p)) web.add(n.id)
  const labelled = nodes.filter((n) => isDrawn(n) && !isWindowRole(n.r) && labelOf(n))
  /** @type {Rect[]} */
  const holes = nodes.filter((n) => n.hole)
  /** @type {{ n: Node, at: Rect }[]} */
  const zones = []
  for (const n of nodes) {
    if (n.hole || parents.has(n.id) || web.has(n.id) || !(isSilent(n.r) || (n.r === 'icon' && !labelOf(n)))) continue
    const at = overlap(n, win)
    if (at && at.w >= MIN_ZONE && at.h >= MIN_ZONE && !labelled.some((o) => centred(at, o))) zones.push({ n, at })
  }
  zones.sort((a, b) => b.at.w * b.at.h - a.at.w * a.at.h)
  for (const { n, at } of zones) {
    if (holes.some((h) => inside(h, at))) continue
    Object.assign(n, at, { hole: 2 })
    holes.push(at)
  }
}

/**
 * @param {Node[]} nodes  una ventana (el primero) y lo que cuelga de ella, padres antes que hijos
 * @returns {Node[]}
 */
export function tidy (nodes) {
  if (!nodes.length) return nodes
  const [win] = nodes
  dropRepeated(nodes)
  markMute(nodes, win)
  // Los que no se pintan se quitan, y lo suyo pasa a colgar del primero de arriba que queda.
  /** @type {Map<number, number>} */
  const up = new Map()
  /** @type {Node[]} */
  const kept = []
  for (const n of nodes) {
    const p = up.get(n.p) ?? n.p
    if (n === win || isDrawn(n)) { n.p = p; kept.push(n) } else up.set(n.id, p)
  }
  // Una ventana sin nada que pintar por dentro (Chrome arrancado sin accesibilidad, un juego) es
  // un hueco entero: se ve que está, con su nombre, y lleva vídeo.
  if (kept.length === 1) win.hole = 1
  return kept
}

/**
 * LA LETRA DE LA VENTANA: la que más se repite va una vez, en su nodo, y los demás solo dicen la
 * suya si es otra. Se conserva la de antes mientras alguien la use: si no, un empate la cambiaba
 * en cada lectura y se volvía a mandar la ventana entera.
 * @param {Node[]} nodes @param {Font | undefined} before
 * @returns {Font | undefined}
 */
export function shareFont (nodes, before) {
  /** @type {Map<string, { f: Font, n: number }>} */
  const seen = new Map()
  for (const { f } of nodes) {
    if (!f) continue
    const k = JSON.stringify(f)
    const s = seen.get(k)
    if (s) s.n++; else seen.set(k, { f, n: 1 })
  }
  const old = before && seen.get(JSON.stringify(before))
  const base = old ? old.f : [...seen.values()].sort((a, b) => b.n - a.n)[0]?.f
  if (!base) return undefined
  const k = JSON.stringify(base)
  for (const n of nodes) if (n.f && JSON.stringify(n.f) === k) delete n.f
  nodes[0].f = base
  return base
}
