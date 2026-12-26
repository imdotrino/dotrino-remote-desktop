/**
 * raise.js — qué ventana X11 es una ventana de accesibilidad, cuando basta con la que más se parece:
 * traerla al frente o leer su icono. Para cerrarla o moverla hace falta estar seguro, y eso lo decide
 * `matchWindows` (wm.js).
 */
import { execFile } from 'node:child_process'

/** @typedef {import('./scene.js').Rect} Rect */
/**
 * Una ventana X11: su título y, si se pudieron leer, su sitio y su tamaño.
 * @typedef {{ name: string, x?: number, y?: number, w?: number, h?: number }} WindowInfo
 */

/**
 * Corre una herramienta de X11 y devuelve lo que escribe. Falla si tarda más de 3 s.
 * @param {string} cmd @param {string[]} args
 * @returns {Promise<string>}
 */
export const run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 3000 }, (err, stdout) => { if (err) reject(err); else resolve(String(stdout)) })
})

/** @type {(code: string, message: string) => Error & { code: string }} */
const fail = (code, message) => Object.assign(new Error(message), { code })

/**
 * ¿Es el mismo título? El de X11 y el de accesibilidad no siempre son iguales: Chrome le añade al
 * de accesibilidad el nombre del perfil («… - Google Chrome - Santiago»). Vale igual, o uno al
 * principio del otro (y no vacío).
 * @param {string} x11 @param {string} a11y
 * @returns {boolean}
 */
export function sameTitle (x11, a11y) {
  if (!x11 || !a11y) return false
  return x11 === a11y || a11y.startsWith(x11) || x11.startsWith(a11y)
}

/**
 * Elige, de las ventanas X11 de un proceso, la que corresponde a la ventana de accesibilidad.
 * El título no siempre es el mismo: Chrome le añade en accesibilidad el nombre del perfil y avisos
 * («… - Google Chrome - Santiago», «High memory usage - 1.2 GB»). Por eso, en orden: el título
 * exacto; si no, la que está en el mismo sitio con el mismo tamaño; si no, la de título más
 * parecido (el de X11 suele ser el principio del de accesibilidad).
 * @param {Array<WindowInfo & { id: string }>} cands
 * @param {string} title
 * @param {Rect | null} [rect]
 * @returns {string | null}
 */
export function pickWindow (cands, title, rect = null) {
  const exact = cands.find((c) => c.name === title)
  if (exact) return exact.id
  // El título de X11 al principio del de accesibilidad (Chrome añade « - <perfil>»): va ANTES
  // que el sitio, porque las ventanas maximizadas de un mismo programa están todas en el mismo
  // sitio con el mismo tamaño, y por sitio salía siempre la primera (dueño, 2026-11-17: elegir
  // una ventana de Chrome «loopea entre las otras»).
  let pre = null
  for (const c of cands) if (c.name && sameTitle(c.name, title) && (!pre || c.name.length > pre.name.length)) pre = c
  if (pre) return pre.id
  if (rect) {
    const near = (/** @type {number | undefined} */ a, /** @type {number} */ b) => a != null && Math.abs(a - b) <= 50
    const same = cands.filter((c) => near(c.x, rect.x) && near(c.y, rect.y) && near(c.w, rect.w) && near(c.h, rect.h))
    // Solo si es UNA: con varias en el mismo sitio, el sitio no dice cuál.
    if (same.length === 1) return same[0].id
  }
  let best = null; let bestLen = 9
  for (const c of cands) {
    let n = 0
    while (n < c.name.length && n < title.length && c.name[n] === title[n]) n++
    if (n > bestLen) { best = c.id; bestLen = n }
  }
  return best
}

/**
 * El título, el sitio y el tamaño de una ventana X11 (`xdotool`). Falla si la ventana ya no está.
 * @param {string} id @param {typeof run} [exec]
 * @returns {Promise<WindowInfo>}
 */
export async function windowInfo (id, exec = run) {
  const out = await exec('xdotool', ['getwindowname', id, 'getwindowgeometry', '--shell', id])
  const [name = '', ...rest] = out.split('\n')
  /** @type {Record<string, number | undefined>} */
  const kv = {}
  for (const l of rest) { const m = /^([A-Z]+)=(-?\d+)$/.exec(l.trim()); if (m) kv[m[1]] = Number(m[2]) }
  return { name: name.trim(), x: kv.X, y: kv.Y, w: kv.WIDTH, h: kv.HEIGHT }
}

/**
 * Las ventanas X11 de un proceso, con su título, sitio y tamaño (para `pickWindow`).
 * @param {number} pid @param {typeof run} exec
 * @param {string} missing  el `code` si falta xdotool (lo que no se puede hacer sin él)
 * @returns {Promise<Array<WindowInfo & { id: string }>>}
 */
export async function windowsOf (pid, exec, missing) {
  /** @type {string[]} */
  let ids
  try {
    ids = (await exec('xdotool', ['search', '--pid', String(pid)])).split('\n').map((s) => s.trim()).filter(Boolean)
  } catch (e) {
    const err = /** @type {NodeJS.ErrnoException & { code?: string | number }} */ (e)
    if (err.code === 'ENOENT') throw fail(missing, 'xdotool is not installed on this machine')
    // `search` sale con 1 cuando no encuentra nada: no hay ventana de ese proceso.
    throw fail('window-not-found', `no window of process ${pid}`)
  }
  /** @type {Array<WindowInfo & { id: string }>} */
  const cands = []
  for (const id of ids) {
    try {
      cands.push({ id, ...await windowInfo(id, exec) })
    } catch (_) { /* una ventana que se cerró mientras se miraba */ }
  }
  return cands
}
