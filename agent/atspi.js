/**
 * atspi.js — lee el escritorio por su ÁRBOL DE ACCESIBILIDAD (AT-SPI), no por sus píxeles.
 *
 * AT-SPI es lo que usan los lectores de pantalla en Linux: cada app publica sus ventanas,
 * botones, menús, celdas y textos, con su posición en pantalla. Va por D-Bus, en un bus
 * propio (el de accesibilidad), y funciona igual en X11 y en Wayland. El cliente D-Bus es
 * el del pilar (`@dotrino/proxy-client/dbus`): no se escribe otro.
 *
 * Lo que sale de aquí es una lista de NODOS planos, en orden de pintado (padres antes que
 * hijos, ventanas de abajo antes que la activa), con un id corto y estable mientras el
 * objeto viva. Quien lo manda (scene.js) solo compara listas.
 *
 * Dos trampas que se pagaron al probarlo (2026-11-16):
 *  - El nodo raíz de cada app NO está «visible» (no tiene SHOWING): si se corta ahí por no
 *    visible, no sale nada de ninguna app.
 *  - Chrome, VS Code, Slack y demás Electron solo publican su árbol si la accesibilidad está
 *    encendida AL ARRANCAR. Encenderla en caliente no les llega: hay que reiniciarlas una vez.
 *    Las apps GTK la publican siempre.
 */
import { openSessionBus, openBus, DBusError } from '@dotrino/proxy-client/dbus'
import { clean, readText } from './text.js'
import { overlap, tidy } from './tree.js'

const ROOT_DEST = 'org.a11y.atspi.Registry'
const ROOT_PATH = '/org/a11y/atspi/accessible/root'
const DEC_PATH = '/org/a11y/atspi/registry/deviceeventcontroller'
/** Los tipos de `GenerateKeyboardEvent` (AtspiKeySynthType). */
const KEY = { SYM: 3, STRING: 4, LOCK: 5, UNLOCK: 6 }
/** Las máscaras de modificador de X: Shift, Control, Mod1 (Alt) y Mod4 (Super). */
export const MOD_MASK = /** @type {const} */ ({ shift: 1, ctrl: 4, alt: 8, super: 64 })
const I_ACC = 'org.a11y.atspi.Accessible'
const I_COMP = 'org.a11y.atspi.Component'
const I_TEXT = 'org.a11y.atspi.Text'
/** El renglón, para `GetStringAtOffset` (AtspiTextGranularity). */
const GRANULARITY_LINE = 3
const I_ACTION = 'org.a11y.atspi.Action'
const I_PROPS = 'org.freedesktop.DBus.Properties'

/** Bits de estado de AT-SPI (AtspiStateType) que importan para dibujar y actuar. */
export const STATE = {
  ACTIVE: 1, CHECKED: 4, DEFUNCT: 6, EDITABLE: 7, ENABLED: 8, EXPANDABLE: 9, EXPANDED: 10,
  FOCUSABLE: 11, FOCUSED: 12, ICONIFIED: 15, MODAL: 16, MULTI_LINE: 17, PRESSED: 20,
  SELECTED: 23, SENSITIVE: 24, SHOWING: 25, VISIBLE: 30, INDETERMINATE: 32
}

/** Los estados que viajan al cliente, como letras: corto y legible en una traza. */
const WIRE_STATES = /** @type {const} */ ([
  ['a', STATE.ACTIVE], ['c', STATE.CHECKED], ['e', STATE.EDITABLE], ['x', STATE.EXPANDED],
  ['f', STATE.FOCUSED], ['s', STATE.SELECTED], ['p', STATE.PRESSED], ['d', STATE.SENSITIVE],
  ['m', STATE.MULTI_LINE], ['i', STATE.INDETERMINATE]
])

/** Tope de nodos por ventana: una tabla de 50.000 filas no puede colgar al agente. */
export const MAX_NODES_PER_WINDOW = 4000
/** Tope de profundidad: hay árboles que se muerden la cola. */
const MAX_DEPTH = 60
/** Tope de hijos que se miran de un nodo (una lista enorme: lo que se ve cabe de sobra). */
const MAX_CHILDREN = 1500

/** Roles cuyo contenido es el TEXTO que tienen dentro (no solo su nombre). */
const TEXT_ROLES = new Set(['text', 'entry', 'password text', 'paragraph', 'label', 'static',
  'heading', 'table cell', 'link', 'terminal', 'document text', 'caption', 'list item', 'spin button'])

/**
 * Roles que no se pueden dibujar desde la accesibilidad: lo de dentro son píxeles (un lienzo,
 * un vídeo, una imagen). Salen como HUECO con su tamaño, que lleva vídeo. `embedded` no está aquí:
 * es lo que hay dentro de una app web entera (VS Code), y solo es un hueco si no publica nada.
 */
const HOLE_ROLES = new Set(['canvas', 'drawing area', 'image', 'video', 'animation'])
/** Lo que recorta a sus hijos: lo de fuera no se ve. */
const CLIP_ROLES = new Set(['scroll pane', 'viewport', 'document web', 'internal frame'])

/**
 * La letra: `z` tamaño en px, `k` familia ('m' de ancho fijo, 's' con remates; sin ella, normal),
 * `b` negrita, `c` y `g` color y fondo («rrggbb»; van los dos o ninguno).
 * @typedef {{ z?: number, k?: 'm' | 's', b?: 1, c?: string, g?: string }} Font
 */
/**
 * Dónde va cada renglón de `t`, desde la esquina del nodo: `x` del comienzo, `y` del centro del
 * primero y `d` entre uno y otro; o, si no van parejos, [x, y, x, y, …].
 * @typedef {{ x: number, y: number, d: number } | number[]} Lines
 */
/**
 * Un nodo tal como viaja. `hole`: 1, píxeles; 2, una zona cuyo contenido la app no publica (tree.js).
 * `f`: su letra; en la ventana, la de todos los que no dicen otra.
 * @typedef {{
 *   id: number, p: number, r: string, n?: string, t?: string,
 *   x: number, y: number, w: number, h: number, s?: string, a?: string[], hole?: 1 | 2,
 *   f?: Font, l?: Lines
 * }} Node
 */

/** Un objeto de AT-SPI: el nombre de su app en el bus y su ruta. */
/** @typedef {[string, string]} Ref */

/**
 * Abre el bus de accesibilidad de esta sesión gráfica.
 * Lanza `no-session-bus` (no hay escritorio: un servidor) o `no-a11y-bus` (el escritorio no
 * trae AT-SPI). Son errores con código, para decirle a la persona cuál de las dos cosas pasa.
 * @returns {Promise<{ session: import('@dotrino/proxy-client/dbus').DBusConnection, bus: import('@dotrino/proxy-client/dbus').DBusConnection }>}
 */
export async function openA11yBus () {
  const session = await deadline(openSessionBus(), 'connecting to the session bus')
  if (!session) throw Object.assign(new Error('no session bus: this machine has no desktop session'), { code: 'no-session-bus' })
  timed(session)
  try {
    const [addr] = await session.call({ destination: 'org.a11y.Bus', path: '/org/a11y/bus', iface: 'org.a11y.Bus', member: 'GetAddress' })
    const bus = await deadline(openBus(String(addr)), 'connecting to the accessibility bus')
    if (!bus) throw Object.assign(new Error(`the accessibility bus is not reachable at ${addr}`), { code: 'no-a11y-bus' })
    return { session, bus: timed(bus) }
  } catch (e) {
    session.close()
    if (e instanceof DBusError && e.dbusName !== NO_REPLY) throw Object.assign(new Error('the desktop has no accessibility service (at-spi2-core)'), { code: 'no-a11y-bus' })
    throw e
  }
}

/**
 * NINGUNA LLAMADA ESPERA PARA SIEMPRE. Una app colgada no contesta a la accesibilidad, y el bus no
 * tiene tope: el agente se quedaba esperando, y como las lecturas van de una en una, ninguna
 * tableta volvía a recibir la escena hasta reiniciarlo (2026-11-17). Pasado `CALL_MS` la llamada
 * falla con el `NoReply` de D-Bus, que el lector ya trata como una app que no está.
 */
export const CALL_MS = 5000
const NO_REPLY = 'org.freedesktop.DBus.Error.NoReply'
/** @template T @param {Promise<T>} p @param {string} what @param {number} [ms] @returns {Promise<T>} */
function deadline (p, what, ms = CALL_MS) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new DBusError(NO_REPLY, `${what}: no answer in ${ms / 1000} s`)), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}
/**
 * Pone el tope a todas las llamadas de una conexión (también las que hace ella misma, `addMatch`).
 * @template {{ call: import('@dotrino/proxy-client/dbus').DBusConnection['call'] }} C
 * @param {C} conn @param {number} [ms]
 * @returns {C}
 */
export function timed (conn, ms = CALL_MS) {
  const call = conn.call.bind(conn)
  conn.call = (m) => deadline(call(m), `${m.member} on ${m.destination}`, ms)
  return conn
}

/**
 * Enciende la accesibilidad del escritorio (las apps GTK publican más, y las que se abran desde
 * ahora también las de Chromium). Devuelve cómo estaba, para dejarla igual al irse.
 *
 * @param {import('@dotrino/proxy-client/dbus').DBusConnection} session
 * @param {boolean} on
 * @returns {Promise<{ IsEnabled: boolean, ScreenReaderEnabled: boolean }>}
 */
export async function setA11y (session, on) {
  const { variant } = await import('@dotrino/proxy-client/dbus')
  /** @type {{ IsEnabled: boolean, ScreenReaderEnabled: boolean }} */
  const before = { IsEnabled: false, ScreenReaderEnabled: false }
  for (const prop of /** @type {const} */ (['IsEnabled', 'ScreenReaderEnabled'])) {
    const [v] = await session.call({ destination: 'org.a11y.Bus', path: '/org/a11y/bus', iface: I_PROPS, member: 'Get', signature: 'ss', body: ['org.a11y.Status', prop] })
    before[prop] = !!v.value
    await session.call({ destination: 'org.a11y.Bus', path: '/org/a11y/bus', iface: I_PROPS, member: 'Set', signature: 'ssv', body: ['org.a11y.Status', prop, variant('b', on)] })
  }
  return before
}

/**
 * Deja la accesibilidad como estaba antes de `setA11y`.
 * @param {import('@dotrino/proxy-client/dbus').DBusConnection} session
 * @param {{ IsEnabled: boolean, ScreenReaderEnabled: boolean }} before
 * @returns {Promise<void>}
 */
export async function restoreA11y (session, before) {
  const { variant } = await import('@dotrino/proxy-client/dbus')
  for (const prop of /** @type {const} */ (['IsEnabled', 'ScreenReaderEnabled'])) {
    await session.call({ destination: 'org.a11y.Bus', path: '/org/a11y/bus', iface: I_PROPS, member: 'Set', signature: 'ssv', body: ['org.a11y.Status', prop, variant('b', before[prop])] })
  }
}

/**
 * ¿Tiene ese bit el conjunto de estados (`au`, dos palabras de 32 bits)?
 * @param {number[]} words @param {number} bit
 * @returns {boolean}
 */
export const hasState = (words, bit) => !!((words[bit >> 5] >>> (bit & 31)) & 1)

/** Los estados que viajan, en letras. @param {number[]} words @returns {string} */
export function wireStates (words) {
  let s = ''
  for (const [ch, bit] of WIRE_STATES) if (hasState(words, bit)) s += ch
  return s
}

/** Una ventana a la vista. */
/** @typedef {{ ref: Ref, id: number, app: string, name: string, active: boolean, ext: number[] }} AppWindow */
/** Un texto, o una tecla (`keysym`) con sus modificadores. */
/** @typedef {{ text?: string, keysym?: number, mods?: Array<keyof typeof MOD_MASK> }} KeyInput */
/**
 * @typedef {object} Reader
 * @property {() => Promise<Ref[]>} apps
 * @property {() => Promise<AppWindow[]>} windows
 * @property {(win: Ref, at: import('./scene.js').Rect) => Promise<Node[]>} walkWindow
 * @property {(id: number, index?: number) => Promise<boolean>} doAction
 * @property {(id: number) => Promise<boolean>} focus
 * @property {(x: number, y: number, event: string) => Promise<void>} mouse
 * @property {(k: KeyInput) => Promise<unknown>} key
 * @property {(id: number) => Ref | null} refOf
 * @property {(ref: Ref) => number} idOf
 * @property {(id: number) => Promise<number>} pidOf
 */

/**
 * El lector: sabe recorrer el árbol, actuar sobre un nodo y generar ratón y teclado.
 * @param {import('@dotrino/proxy-client/dbus').DBusConnection} bus  el de accesibilidad
 * @returns {Reader}
 */
export function makeReader (bus) {
  /** @type {Map<string, number>} "bus path" → id corto */
  const ids = new Map()
  /** @type {Map<number, Ref>} id corto → objeto */
  const refs = new Map()
  let nextId = 1

  /** @param {Ref} ref */
  const idOf = (ref) => {
    const k = ref[0] + ' ' + ref[1]
    let id = ids.get(k)
    if (!id) { id = nextId++; ids.set(k, id); refs.set(id, ref) }
    return id
  }

  /**
   * @param {Ref} ref @param {string} iface @param {string} member
   * @param {string} [signature] @param {import('@dotrino/proxy-client/dbus').DBusValue[]} [body]  valores de D-Bus: su forma la dice `signature`
   */
  const call = (ref, iface, member, signature = '', body = []) =>
    bus.call({ destination: ref[0], path: ref[1], iface, member, signature, body })

  /** @param {Ref} ref @param {string} iface @param {string} prop */
  const prop = async (ref, iface, prop) => (await call(ref, I_PROPS, 'Get', 'ss', [iface, prop]))[0].value

  /** La interfaz de texto de un objeto. @param {Ref} ref @returns {import('./text.js').TextSource} */
  const textOf = (ref) => ({
    count: () => prop(ref, I_TEXT, 'CharacterCount').then(Number),
    text: async (from, to) => String((await call(ref, I_TEXT, 'GetText', 'ii', [from, to]))[0]),
    extents: async (at) => { const [x, y, w, h] = await call(ref, I_TEXT, 'GetCharacterExtents', 'iu', [at, 0]); return { x, y, w, h } },
    line: async (at) => { const [, from, to] = await call(ref, I_TEXT, 'GetStringAtOffset', 'iu', [at, GRANULARITY_LINE]); return { from, to } },
    attributes: async (n) => { const [at, from, to] = await call(ref, I_TEXT, 'GetAttributeRun', 'ib', [n, true]); return { at, size: to - from } }
  })

  /** Las apps que publican algo. @returns {Promise<Ref[]>} */
  async function apps () {
    const [kids] = await call([ROOT_DEST, ROOT_PATH], I_ACC, 'GetChildren')
    return kids
  }

  /**
   * Lo que se sabe de un objeto sin mirar a sus hijos. `null` si ya no existe o no se ve.
   * @param {Ref} ref
   * @param {boolean} isApp  el nodo raíz de una app nunca tiene SHOWING (ver arriba)
   * @param {import('./scene.js').Rect} [clip]  lo que se ve de lo que lo contiene: con él se lee el texto
   */
  async function describe (ref, isApp, clip) {
    try {
      const [[role], [states], [ifaces]] = await Promise.all([
        call(ref, I_ACC, 'GetRoleName'), call(ref, I_ACC, 'GetState'), call(ref, I_ACC, 'GetInterfaces')
      ])
      if (!isApp && (!hasState(states, STATE.SHOWING) || hasState(states, STATE.DEFUNCT))) return null
      const has = new Set(ifaces)
      const [name, ext, count, actions] = await Promise.all([
        prop(ref, I_ACC, 'Name'),
        has.has(I_COMP) ? call(ref, I_COMP, 'GetExtents', 'u', [0]).then((r) => r[0]) : null,
        prop(ref, I_ACC, 'ChildCount'),
        has.has(I_ACTION) ? call(ref, I_ACTION, 'GetActions').then((r) => r[0].map((/** @type {[string, string, string]} */ a) => a[0])).catch(() => []) : []
      ])
      /** @type {Awaited<ReturnType<typeof readText>>} */
      let read = { text: '' }
      const box = ext && { x: ext[0], y: ext[1], w: ext[2], h: ext[3] }
      const seen = box && clip && overlap(box, clip)
      if (seen && has.has(I_TEXT) && TEXT_ROLES.has(role)) {
        try { read = await readText(textOf(ref), box, seen) } catch (e) {
          // Un texto que no se deja leer se dibuja con su nombre.
          if (!(e instanceof DBusError)) throw e
        }
      }
      return { role, states, name: clean(String(name || '')).trim(), ext, count: Number(count) || 0, actions, seen, ...read }
    } catch (e) {
      // El objeto se fue entre que se listó y se le preguntó: es lo normal en un escritorio vivo.
      if (e instanceof DBusError) return null
      throw e
    }
  }

  /**
   * Recorre UNA ventana entera y devuelve sus nodos visibles en orden de pintado.
   * Los hijos de un nivel se piden a la vez: el bus está en esta máquina, y en serie una
   * ventana de mil nodos tardaba lo que tardan miles de idas y vueltas.
   *
   * @param {Ref} win
   * @param {import('./scene.js').Rect} at  dónde está
   * @returns {Promise<Node[]>}
   */
  async function walkWindow (win, at) {
    let budget = MAX_NODES_PER_WINDOW
    /**
     * Un nodo y lo que cuelga de él, en orden de pintado. Cada rama devuelve SU lista y el
     * padre las junta en el orden de sus hijos: así ir en paralelo no cambia el orden.
     * @param {Ref} ref @param {number} parent @param {number} depth @param {import('./scene.js').Rect} clip
     * @returns {Promise<Node[]>}
     */
    async function visit (ref, parent, depth, clip) {
      if (budget <= 0 || depth > MAX_DEPTH) return []
      const d = await describe(ref, false, clip)
      if (!d) return []
      // SIN POSICIÓN NO SE DIBUJA, PERO SE ENTRA: la pestaña de un cuaderno GTK no publica su sitio y
      // de ella cuelga la lista de archivos de Thunar entera. Cortar aquí la dejaba vacía.
      if (!d.ext || d.ext[2] <= 0 || d.ext[3] <= 0) {
        if (!d.count) return []
        /** @type {Ref[]} */
        let kids = []
        try { kids = (await call(ref, I_ACC, 'GetChildren'))[0] } catch (e) { if (!(e instanceof DBusError)) throw e }
        return (await Promise.all(kids.slice(0, MAX_CHILDREN).map((k) => visit(k, parent, depth + 1, clip)))).flat()
      }
      const [x, y, w, h] = d.ext
      budget--
      const id = idOf(ref)
      /** @type {Node} */
      const node = { id, p: parent, r: d.role, x, y, w, h }
      if (d.name && d.name !== d.text) node.n = d.name
      if (d.text) node.t = d.text
      if (d.font && node.t) node.f = d.font
      if (d.lines && node.t) node.l = d.lines
      // Con varios renglones se dice siempre: un cliente que no conoce `l` los pinta por esta letra.
      let s = wireStates(d.states)
      if (d.lines && !s.includes('m')) s += 'm'
      if (s) node.s = s
      if (d.actions.length) node.a = d.actions
      if (HOLE_ROLES.has(d.role)) node.hole = 1
      if (!d.count && d.role === 'embedded') node.hole = 1
      if (!d.count || node.hole) return [node]
      /** @type {Ref[]} */
      let kids = []
      try { kids = (await call(ref, I_ACC, 'GetChildren'))[0] } catch (e) { if (!(e instanceof DBusError)) throw e }
      const parts = await Promise.all(kids.slice(0, MAX_CHILDREN).map((k) => visit(k, id, depth + 1, CLIP_ROLES.has(d.role) && d.seen ? d.seen : clip)))
      const inner = parts.flat()
      if (d.role === 'embedded' && !inner.length) node.hole = 1
      return [node, ...inner]
    }
    return tidy(await visit(win, 0, 0, at))
  }

  /**
   * Las ventanas que se ven ahora, de abajo arriba: la ACTIVA, la última (es la que está
   * encima). AT-SPI no da el orden real de apilado en X11; esto es lo honesto que se sabe.
   *
   * @returns {Promise<AppWindow[]>}
   */
  async function windows () {
    /** @type {AppWindow[]} */
    const list = []
    const appRefs = await apps()
    await Promise.all(appRefs.map(async (appRef) => {
      let appName = ''
      /** @type {Ref[]} */
      let kids = []
      try {
        appName = String(await prop(appRef, I_ACC, 'Name') || '')
        kids = (await call(appRef, I_ACC, 'GetChildren'))[0]
      } catch (e) { if (e instanceof DBusError) return; throw e }
      await Promise.all(kids.map(async (w) => {
        const d = await describe(w, false)
        if (!d || !d.ext || d.ext[2] <= 0 || d.ext[3] <= 0) return
        if (hasState(d.states, STATE.ICONIFIED)) return
        list.push({ ref: w, id: idOf(w), app: appName, name: d.name, active: hasState(d.states, STATE.ACTIVE), ext: d.ext })
      }))
    }))
    // Primero las grandes que no están activas (el fondo de escritorio, el panel suele ser
    // pequeño y va arriba del fondo), al final la activa.
    // Desempate por id: se leen en paralelo y llegan en cualquier orden; sin él, dos ventanas del
    // mismo tamaño cambiaban de sitio en cada lectura y salía un parche sin cambios.
    list.sort((a, b) => (Number(a.active) - Number(b.active)) || (b.ext[2] * b.ext[3] - a.ext[2] * a.ext[3]) || (a.id - b.id))
    return list
  }

  /**
   * Ejecuta la acción `index` de un nodo (la «pulsación» de un botón, abrir un menú…).
   * @param {number} id @param {number} [index]
   */
  async function doAction (id, index = 0) {
    const ref = refs.get(id)
    if (!ref) throw Object.assign(new Error(`unknown node ${id}`), { code: 'no-node' })
    const [ok] = await call(ref, I_ACTION, 'DoAction', 'i', [index])
    return !!ok
  }

  /** Pone el foco en un nodo (un campo antes de escribir en él). @param {number} id */
  async function focus (id) {
    const ref = refs.get(id)
    if (!ref) throw Object.assign(new Error(`unknown node ${id}`), { code: 'no-node' })
    const [ok] = await call(ref, I_COMP, 'GrabFocus')
    return !!ok
  }

  /**
   * Ratón de verdad, en coordenadas de pantalla. `event` es el de AT-SPI: `b<n>c` (clic con el
   * botón n), `b<n>p`/`b<n>r` (bajar/soltar), `b<n>d` (doble clic), `abs` (solo mover); la
   * rueda son los botones 4 (arriba) y 5 (abajo).
   * @param {number} x @param {number} y @param {string} event
   */
  async function mouse (x, y, event) {
    await bus.call({ destination: ROOT_DEST, path: DEC_PATH, iface: 'org.a11y.atspi.DeviceEventController', member: 'GenerateMouseEvent', signature: 'iis', body: [Math.round(x), Math.round(y), event] })
  }

  /**
   * Teclado de verdad. Un texto se escribe tal cual (`KEY_STRING`); una tecla va por su keysym de
   * X (`KEY_SYM`). Con modificadores (Ctrl+C, Alt+Tab) se BLOQUEAN antes de la tecla y se sueltan
   * después (`KEY_LOCKMODIFIERS`/`KEY_UNLOCKMODIFIERS`, con su máscara de X): AT-SPI no da el
   * keycode de un keysym, y sin él no se puede «mantener pulsado» de otro modo.
   * @param {KeyInput} k
   */
  async function key (k) {
    /** @param {number} code @param {string} str @param {number} type */
    const gen = (code, str, type) => bus.call({ destination: ROOT_DEST, path: DEC_PATH, iface: 'org.a11y.atspi.DeviceEventController', member: 'GenerateKeyboardEvent', signature: 'isu', body: [code, str, type] })
    const mask = (k.mods || []).reduce((m, x) => m | MOD_MASK[x], 0)
    if (typeof k.text === 'string' && k.text) {
      if (mask) throw Object.assign(new Error('modifiers go with a keysym, not with text'), { code: 'bad-key' })
      return gen(0, k.text, KEY.STRING)
    }
    if (typeof k.keysym !== 'number') throw Object.assign(new Error('nothing to type'), { code: 'bad-key' })
    if (!mask) return gen(k.keysym, '', KEY.SYM)
    await gen(mask, '', KEY.LOCK)
    try { await gen(k.keysym, '', KEY.SYM) } finally { await gen(mask, '', KEY.UNLOCK) }
  }

  /**
   * El proceso de la app a la que pertenece un nodo: el bus lo sabe por su nombre en el bus.
   * @param {number} id
   */
  async function pidOf (id) {
    const ref = refs.get(id)
    if (!ref) throw Object.assign(new Error(`unknown node ${id}`), { code: 'no-node' })
    const [pid] = await bus.call({ destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'GetConnectionUnixProcessID', signature: 's', body: [ref[0]] })
    return Number(pid)
  }

  /** El objeto de un id, para quien lo necesite (las pruebas). @param {number} id */
  const refOf = (id) => refs.get(id) || null

  return { apps, windows, walkWindow, doAction, focus, mouse, key, refOf, idOf, pidOf }
}
