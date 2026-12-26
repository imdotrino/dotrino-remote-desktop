/**
 * text.js — el texto de un nodo tal como se ve: el trozo que está a la vista (no el comienzo del
 * documento), renglón a renglón y con su letra. Todo sale de la interfaz `Text` de AT-SPI.
 */

/** @typedef {import('./scene.js').Rect} Rect */
/** @typedef {import('./atspi.js').Font} Font */
/** @typedef {import('./atspi.js').Lines} Lines */
/**
 * La interfaz `Text` de un objeto, ya atada a él (atspi.js).
 * @typedef {object} TextSource
 * @property {() => Promise<number>} count
 * @property {(from: number, to: number) => Promise<string>} text
 * @property {(at: number) => Promise<Rect>} extents  de un carácter, en la pantalla
 * @property {(at: number) => Promise<{ from: number, to: number }>} line  el renglón que lo contiene, como se ve
 * @property {(at: number) => Promise<{ at: Record<string, string>, size: number }>} attributes  los de
 *   un carácter, y cuántos seguidos los comparten
 */

/** Lo que se lee de un texto del que no se sabe qué trozo se ve. */
export const MAX_TEXT = 2000
/** Lo más que se lee de lo que se ve: una pantalla llena de letra pequeña cabe de sobra. */
const MAX_VISIBLE = 8000
const MAX_ROWS = 200
/** El tamaño que se supone si la app no lo dice. */
const DEFAULT_PX = 13

/** Los caracteres de iconos (codicons y demás) solo existen en la letra de la app; U+FFFC es «aquí va un hijo». @param {string} s */
export const clean = (s) => s.replace(/[\uE000-\uF8FF\u{F0000}-\u{10FFFF}]/gu, '').replace(/\uFFFC/g, ' ')

/** «r,g,b» en 0–255 (Chromium, Firefox) o en 0–65535 (GTK) → «rrggbb». @param {string | undefined} s */
function hex (s) {
  const v = (s || '').split(',').map(Number)
  if (v.length !== 3 || v.some((n) => !Number.isFinite(n) || n < 0)) return undefined
  const k = v.some((n) => n > 255) ? 257 : 1
  return v.map((n) => Math.min(255, Math.round(n / k)).toString(16).padStart(2, '0')).join('')
}

/** El contraste entre dos colores «rrggbb» (WCAG, de 1 a 21). @param {string} a @param {string} b */
export function contrast (a, b) {
  const lum = (/** @type {string} */ c) => {
    const [r, g, b] = [0, 2, 4].map((i) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * La letra, de los atributos de AT-SPI. Solo lo que se sabe.
 * @param {Record<string, string>} at
 * @returns {Font | undefined}
 */
export function fontOf (at) {
  /** @type {Font} */
  const f = {}
  const pt = parseFloat(at.size)
  if (pt > 0) f.z = Math.round(pt * 96 / 72)
  const family = at['family-name'] || ''
  if (/mono|courier|consol|menlo|typewriter|\bcode\b/i.test(family)) f.k = 'm'
  else if (/serif|times|georgia|roman/i.test(family) && !/sans/i.test(family)) f.k = 's'
  if (Number(at.weight) >= 600 || at.weight === 'bold') f.b = 1
  const c = hex(at['fg-color']); const g = hex(at['bg-color'])
  // GTK dice «fondo negro» cuando no tiene fondo. Nadie escribe casi del mismo color que el fondo:
  // si no contrastan, el fondo es mentira. El color sin su fondo tampoco sirve.
  if (c && g && contrast(c, g) >= 2.5) { f.c = c; f.g = g }
  return Object.keys(f).length ? f : undefined
}

/**
 * El primer carácter para el que se cumple `test`, que es falso al principio y verdadero desde uno.
 * @param {number} n @param {(at: number) => Promise<boolean>} test
 */
async function firstWhere (n, test) {
  let lo = 0; let hi = n
  while (lo < hi) { const m = (lo + hi) >> 1; if (await test(m)) hi = m; else lo = m + 1 }
  return lo
}

/** @typedef {{ s: string, x: number, y: number, w: number, h: number }} Row  `x`, `y`: del primer carácter */

/**
 * Los renglones de un trozo de texto, como se ven: por sus saltos y, si uno no cabe a lo ancho, por
 * donde lo partió la app.
 * @param {TextSource} src @param {string} text @param {number} from @param {number} width
 * @returns {Promise<Row[]>}
 */
async function rowsOf (src, text, from, width) {
  /** @type {{ chars: string[], at: number }[]} */
  const parts = []
  let at = from
  for (const s of text.split('\n').slice(0, MAX_ROWS)) { const chars = [...s]; parts.push({ chars, at }); at += chars.length + 1 }
  const got = await Promise.all(parts.map(async ({ chars, at }) => {
    const end = at + chars.length
    const first = await src.extents(at)
    /** @type {Row[]} */
    const rows = [{ s: chars.join(''), ...first }]
    // La letra más estrecha ronda el tercio de su alto: si ni así se sale, no hace falta preguntar.
    if (chars.length * first.h * 0.3 < width) return rows
    if ((await src.extents(end - 1)).y < first.y + first.h / 2) return rows
    rows.length = 0
    for (let o = at; o < end && rows.length < MAX_ROWS;) {
      const { to } = await src.line(o)
      const stop = Math.min(end, to > o ? to : end)
      rows.push({ s: chars.slice(o - at, stop - at).join('').trimEnd(), ...await src.extents(o) })
      o = stop
    }
    return rows
  }))
  return got.flat().slice(0, MAX_ROWS)
}

/**
 * Dónde va cada renglón, desde la esquina del nodo; `y`, el centro del renglón. Si van todos a la
 * misma distancia, tres números; si no, dos por renglón.
 * @param {Row[]} rows @param {Rect} box
 * @returns {Lines}
 */
export function placesOf (rows, box) {
  const at = rows.map((r) => [Math.round(r.x - box.x), Math.round(r.y + r.h / 2 - box.y)])
  const [x, y] = at[0]
  const d = rows.length > 1 ? Math.round((at[at.length - 1][1] - y) / (rows.length - 1) * 100) / 100 : 0
  // La última línea en blanco no siempre dice bien su sitio, y no se pinta: no cuenta.
  const even = at.every(([ax, ay], i) => !rows[i].s.trim() || (Math.abs(ax - x) <= 1 && Math.abs(ay - (y + d * i)) <= 1.5))
  return even ? { x, y, d } : at.flat()
}

/**
 * @param {TextSource} src
 * @param {Rect} box   el nodo
 * @param {Rect} clip  lo que se ve de él
 * @returns {Promise<{ text: string, lines?: Lines, font?: Font }>}
 */
export async function readText (src, box, clip) {
  const n = await src.count()
  if (!(n > 0)) return { text: '' }
  const head = await src.text(0, Math.min(n, MAX_TEXT))
  // Solo hijos o iconos: aquí no hay nada escrito.
  if (!clean(head).trim()) return { text: '' }
  let font = fontOf((await src.attributes(0)).at)
  const px = font?.z || DEFAULT_PX
  const flat = { text: clean(head).trimEnd(), ...(font ? { font } : {}) }
  if (box.h < px * 2.2 || (!head.includes('\n') && n * px * 0.3 < box.w)) return flat

  const [a, b] = await Promise.all([src.extents(0), src.extents(n - 1)])
  // Una app que no dice dónde va cada letra: su texto va seguido, como siempre.
  if (a.h <= 0 || (n > 1 && a.x === b.x && a.y === b.y && a.w === b.w)) return flat
  const bottom = clip.y + clip.h
  const from = a.y + a.h > clip.y ? 0 : await firstWhere(n, async (i) => { const e = await src.extents(i); return e.y + e.h > clip.y + 1 })
  const to = b.y < bottom ? n : await firstWhere(n, async (i) => (await src.extents(i)).y >= bottom)
  if (from >= to) return { text: '', ...(font ? { font } : {}) }
  // En un archivo de código el primer renglón suele ser un comentario, de otro color que el resto:
  // se toma la letra del trozo más largo de los dos que se miran.
  const [one, two] = await Promise.all([src.attributes(from), src.attributes((from + to) >> 1)])
  font = fontOf((two.size > one.size ? two : one).at)
  const seen = from === 0 && to <= MAX_TEXT ? [...head].slice(0, to).join('') : await src.text(from, Math.min(to, from + MAX_VISIBLE))
  const rows = await rowsOf(src, seen, from, box.w)
  while (rows.length && !rows[rows.length - 1].s.trim()) rows.pop()
  if (!rows.length) return { text: '', ...(font ? { font } : {}) }
  return { text: rows.map((r) => clean(r.s).trimEnd()).join('\n'), lines: placesOf(rows, box), ...(font ? { font } : {}) }
}
