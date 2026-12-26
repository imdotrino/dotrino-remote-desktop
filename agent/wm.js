/**
 * wm.js — lo que sabe y lo que hace el GESTOR DE VENTANAS: qué ventanas hay (también las de las
 * apps que no publican accesibilidad, y las minimizadas), qué permite cada una, y las órdenes de
 * cerrar, minimizar, maximizar, restaurar, mover y traer al frente.
 *
 * La accesibilidad no sabe nada de esto: no ve las minimizadas, informa mal cuál está activa (una
 * app de Electron se queda «activa» para siempre) y su `GrabFocus` sobre una ventana devuelve
 * `false`. Se habla con el gestor por EWMH, el mismo idioma de cualquier barra de tareas (x11.js).
 *
 * CERRAR ES SIEMPRE EL CIERRE NORMAL: el gestor le manda a la app `WM_DELETE_WINDOW`, y la app
 * pregunta por lo que no se guardó. A una ventana que no lo entiende el gestor la mataría, así que
 * esa no ofrece cerrar.
 *
 * Solo X11: en Wayland ningún programa puede mover ni cerrar ventanas de otros, por diseño.
 */
import { openX } from './x11.js'
import { sameTitle } from './raise.js'

/** @typedef {import('./scene.js').Rect} Rect */
/** @typedef {import('./scene.js').WindowOp} WindowOp */
/** @typedef {import('./scene.js').WindowCan} WindowCan */
/**
 * Una ventana, según el gestor. `shown`: la enseñaría una barra de tareas (las minimizadas también).
 * @typedef {Rect & { window: string, pid: number, title: string, shown: boolean, min: boolean,
 *   max: boolean, modal: boolean, can: WindowCan[] }} ClientWindow
 */
/**
 * @typedef {object} WindowsNow
 * @property {ClientWindow[]} windows
 * @property {ClientWindow | null} active  la que tiene el foco, sea del tipo que sea
 * @property {{ w: number, h: number }} screen
 */

/** Las órdenes que se aceptan. */
export const WINDOW_OPS = /** @type {ReadonlySet<string>} */ (new Set(['close', 'minimize', 'maximize', 'restore', 'move', 'raise']))

/** Los tipos de ventana que enseña una barra de tareas, y a los que se les puede dar órdenes. */
const SHOWN_TYPES = new Set(['_NET_WM_WINDOW_TYPE_NORMAL', '_NET_WM_WINDOW_TYPE_DIALOG', '_NET_WM_WINDOW_TYPE_UTILITY'])
/** @type {Record<WindowCan, string>} */
const ACTIONS = {
  close: '_NET_WM_ACTION_CLOSE',
  minimize: '_NET_WM_ACTION_MINIMIZE',
  maximize: '_NET_WM_ACTION_MAXIMIZE_VERT',
  move: '_NET_WM_ACTION_MOVE'
}
const MAX_V = '_NET_WM_STATE_MAXIMIZED_VERT'
const MAX_H = '_NET_WM_STATE_MAXIMIZED_HORZ'
/** «Lo pide la persona, no la app»: sin esto el gestor puede negar el foco. */
const SOURCE_USER = 2
/** `_NET_MOVERESIZE_WINDOW`: gravedad estática (la posición es la de la ventana, sin su marco), y van x e y. */
const MOVE_FLAGS = 10 | (1 << 8) | (1 << 9) | (SOURCE_USER << 12)

/** @type {(code: string, message: string) => Error & { code: string }} */
const fail = (code, message) => Object.assign(new Error(message), { code })

/**
 * Lo que se sabe de una ventana por sus propiedades. Sin tipo cuenta como normal (lo dice la
 * especificación).
 * @param {{ types: string[], states: string[], actions: string[], protocols: string[] }} p
 * @returns {Pick<ClientWindow, 'shown' | 'min' | 'max' | 'modal' | 'can'>}
 */
export function traitsOf ({ types, states, actions, protocols }) {
  const ordinary = !types.length || types.some((t) => SHOWN_TYPES.has(t))
  const min = states.includes('_NET_WM_STATE_HIDDEN')
  const max = states.includes(MAX_V) && states.includes(MAX_H)
  // Lo que el gestor dice que se puede pero no hace nada tampoco se ofrece: mover una maximizada.
  /** @type {Record<WindowCan, boolean>} */
  const makesSense = { close: protocols.includes('WM_DELETE_WINDOW'), minimize: !min, maximize: !min && !max, move: !min && !max }
  const can = /** @type {WindowCan[]} */ (Object.keys(ACTIONS)).filter((k) => actions.includes(ACTIONS[k]) && makesSense[k])
  return {
    shown: ordinary && !states.includes('_NET_WM_STATE_SKIP_TASKBAR'),
    min,
    max,
    modal: states.includes('_NET_WM_STATE_MODAL'),
    // Ni el panel ni el fondo del escritorio se cierran desde lejos, aunque el gestor lo permita.
    can: ordinary ? can : []
  }
}

/** ¿Están en el mismo sitio? El marco y la sombra separan los bordes unos píxeles. @param {Rect} a @param {Rect} b */
const near = (a, b) => Math.abs(a.x - b.x) <= 50 && Math.abs(a.y - b.y) <= 50 && Math.abs(a.w - b.w) <= 50 && Math.abs(a.h - b.h) <= 50

/**
 * Qué ventana del gestor es cada ventana de accesibilidad. Una orden se da sobre lo que sale de
 * aquí, así que SOLO SE EMPAREJA LO QUE NO TIENE DUDA: con dos ventanas iguales (mismo título y
 * mismo sitio), cerrar la que no era sería peor que no ofrecerlo. A esas las distingue lo que ya
 * se sabía de antes (`before`).
 * @param {Array<Rect & { id: number, pid: number, name: string }>} wins
 * @param {ClientWindow[]} clients
 * @param {Map<number, string>} [before]  lo emparejado en la lectura anterior
 * @returns {Map<number, string>}  id del nodo → ventana del gestor
 */
export function matchWindows (wins, clients, before = new Map()) {
  /** @type {Map<number, string>} */
  const out = new Map()
  const taken = new Set()
  /** @typedef {(w: typeof wins[number], c: ClientWindow) => boolean} Rule */
  /** @type {Rule[]} de lo más seguro a lo menos */
  const rules = [
    (w, c) => c.title === w.name && near(w, c),
    (w, c) => c.title === w.name,
    (w, c) => sameTitle(c.title, w.name) && near(w, c),
    (w, c) => sameTitle(c.title, w.name),
    near
  ]
  for (const rule of rules) {
    for (const w of wins) {
      if (out.has(w.id)) continue
      const cands = clients.filter((c) => c.pid === w.pid && !taken.has(c.window) && rule(w, c))
      if (cands.length !== 1) continue
      if (wins.some((o) => o !== w && !out.has(o.id) && o.pid === w.pid && rule(o, cands[0]))) continue
      out.set(w.id, cands[0].window); taken.add(cands[0].window)
    }
  }
  for (const w of wins) {
    const known = before.get(w.id)
    if (out.has(w.id) || !known || taken.has(known) || !clients.some((c) => c.window === known && c.pid === w.pid)) continue
    out.set(w.id, known); taken.add(known)
  }
  return out
}

/**
 * @param {{ session?: string, open?: typeof openX, log?: (m: string) => void }} [o]
 */
export function makeWindowManager ({ session = process.env.XDG_SESSION_TYPE || '', open = openX, log = () => {} } = {}) {
  /** @type {import('./x11.js').XConnection | null} */
  let x = null
  let told = ''

  /** La conexión, abriéndola si hace falta. `null` si aquí no hay X11. */
  async function connect () {
    if (session === 'wayland') return null
    if (x && !x.closed) return x
    x = null
    try { x = await open(); told = '' } catch (e) {
      const why = /** @type {Error} */ (e).message
      // Se vuelve a probar en cada lectura: se dice una vez, no una por segundo.
      if (why !== told) { told = why; log(`no window manager: ${why}`) }
    }
    return x
  }

  /** @param {import('./x11.js').XConnection} x @param {number} id @returns {Promise<ClientWindow>} */
  async function describe (x, id) {
    const [types, states, actions, protocols, [pid = 0], name, old, g] = await Promise.all([
      x.atoms(id, '_NET_WM_WINDOW_TYPE'), x.atoms(id, '_NET_WM_STATE'), x.atoms(id, '_NET_WM_ALLOWED_ACTIONS'),
      x.atoms(id, 'WM_PROTOCOLS'), x.numbers(id, '_NET_WM_PID'), x.text(id, '_NET_WM_NAME'), x.text(id, 'WM_NAME'), x.geometry(id)
    ])
    return { window: String(id), pid, title: name || old, ...g, ...traitsOf({ types, states, actions, protocols }) }
  }

  /** ¿Hay un gestor de ventanas vivo que entienda EWMH? @param {import('./x11.js').XConnection} x */
  async function managed (x) {
    const [check] = await x.numbers(x.root, '_NET_SUPPORTING_WM_CHECK')
    if (!check) return false
    // Un gestor que se fue deja la propiedad de la raíz, pero su ventana ya no existe.
    try { return (await x.numbers(check, '_NET_SUPPORTING_WM_CHECK'))[0] === check } catch (_) { return false }
  }

  /**
   * Las ventanas de ahora, o `null` si no se puede saber (Wayland, sin gestor): entonces solo
   * cuenta la accesibilidad y no se ofrece ninguna orden.
   * @returns {Promise<WindowsNow | null>}
   */
  async function read () {
    const x = await connect()
    if (!x) return null
    try {
      if (!await managed(x)) return null
      const [ids, [activeId = 0]] = await Promise.all([x.numbers(x.root, '_NET_CLIENT_LIST'), x.numbers(x.root, '_NET_ACTIVE_WINDOW')])
      // Una ventana que se cerró mientras se miraba no está, y ya.
      const got = await Promise.all([...new Set(activeId ? [...ids, activeId] : ids)].map((id) => describe(x, id).catch(() => null)))
      const known = /** @type {ClientWindow[]} */ (got.filter(Boolean))
      return {
        windows: known.filter((w) => ids.includes(Number(w.window))),
        active: known.find((w) => Number(w.window) === activeId) || null,
        screen: x.screen
      }
    } catch (e) {
      log(`could not read the windows: ${/** @type {Error} */ (e).message}`)
      return null
    }
  }

  /**
   * Le da una orden a una ventana. Se vuelve a mirar qué permite AHORA: lo que vio el cliente
   * puede haber cambiado.
   * @param {string} window @param {WindowOp} op
   * @param {{ dx: number, dy: number }} [by]  cuánto se mueve (solo `move`)
   * @returns {Promise<void>}
   */
  async function command (window, op, by) {
    const x = await connect()
    if (!x || !await managed(x)) throw fail('no-window-manager', 'this machine has no window manager that takes orders')
    const id = Number(window)
    if (!(await x.numbers(x.root, '_NET_CLIENT_LIST')).includes(id)) throw fail('window-not-found', `window ${window} is gone`)
    const w = await describe(x, id)
    const refuse = () => fail('not-allowed', `this window does not allow ${op}`)
    if (op !== 'restore' && op !== 'raise' && !w.can.includes(op)) throw refuse()
    switch (op) {
      case 'close': return x.message(id, '_NET_CLOSE_WINDOW', [0, SOURCE_USER])
      case 'minimize': return x.message(id, 'WM_CHANGE_STATE', [3]) // IconicState
      case 'maximize': return x.message(id, '_NET_WM_STATE', [1, MAX_V, MAX_H, SOURCE_USER])
      case 'raise': return x.message(id, '_NET_ACTIVE_WINDOW', [SOURCE_USER, 0, 0])
      case 'restore':
        if (w.min) return x.message(id, '_NET_ACTIVE_WINDOW', [SOURCE_USER, 0, 0])
        if (w.max) return x.message(id, '_NET_WM_STATE', [0, MAX_V, MAX_H, SOURCE_USER])
        throw refuse()
      case 'move':
        if (!by) throw fail('bad-input', 'move needs where to')
        return x.message(id, '_NET_MOVERESIZE_WINDOW', [MOVE_FLAGS, w.x + by.dx, w.y + by.dy])
    }
  }

  return { read, command, close: () => { x?.close(); x = null } }
}
