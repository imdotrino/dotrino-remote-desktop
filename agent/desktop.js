/**
 * desktop.js — el escritorio VIVO: lee la escena, se entera de lo que cambia y avisa.
 *
 * Solo trabaja mientras alguien mira (`watch`): sin nadie no lee nada ni escucha eventos.
 *
 * Cómo se entera de los cambios, sin leer la pantalla entera a cada rato:
 *  - Los EVENTOS de accesibilidad (`object:*`: cambió un texto, un estado, los hijos…) marcan
 *    como sucias las ventanas de la app que los manda, y solo esas se vuelven a leer, juntando
 *    los eventos de `SETTLE_MS` (escribir una palabra no son diez lecturas).
 *  - MOVER una ventana no manda ningún evento, y mueve todo lo de dentro. Por eso la LISTA de
 *    ventanas (barata: 9 ms con 26) se mira cada `WINDOWS_MS`, y la que cambió de sitio o de
 *    tamaño se vuelve a leer entera.
 *  - Y por si una app no avisa de algo, cada `FULL_MS` se relee todo. Es la red de seguridad,
 *    no el mecanismo: si sin ella algo no se viera, el fallo está arriba.
 */
import { makeReader, openA11yBus, setA11y, restoreA11y } from './atspi.js'
import { diff, screenOf } from './scene.js'
import { shareFont } from './tree.js'
import { pickWindow, sameTitle } from './raise.js'
import { makeWindowManager, matchWindows } from './wm.js'

export const SETTLE_MS = 120
export const WINDOWS_MS = 1000
export const FULL_MS = 5000
/** Lo que tarda el gestor de ventanas en cumplir una orden: después se vuelve a mirar. */
const COMMAND_MS = 150
/** Lo que queda siempre a la vista de una ventana que se mueve, para poder volver a cogerla. */
const GRIP = 80

/** @typedef {import('./scene.js').Scene} Scene */
/** @typedef {import('./scene.js').Patch} Patch */
/** @typedef {import('./atspi.js').Node} Node */
/** @typedef {import('./wm.js').ClientWindow} ClientWindow */
/**
 * @typedef {object} Desktop
 * @property {(onPatch: (p: Patch) => void) => Promise<{ scene: Scene, unwatch: () => void }>} watch
 * @property {number} watching  cuántos miran ahora
 * @property {Scene} scene  la última leída
 * @property {(id: number) => Promise<number>} pidOf
 * @property {boolean} manages  ¿se les puede dar órdenes a las ventanas? (X11 con gestor de ventanas)
 * @property {(id: number, op: import('./scene.js').WindowOp, to?: { x: number, y: number }) => Promise<void>} command
 *   una orden a una ventana de la escena; `to`: dónde queda su esquina al moverla
 * @property {import('./atspi.js').Reader | null} reader  `null` si nadie mira
 * @property {() => Promise<void>} stop
 */

/** @type {(code: string, message: string) => Error & { code: string }} */
const fail = (code, message) => Object.assign(new Error(message), { code })

/**
 * @param {{ log?: (msg: string) => void, a11y?: boolean, wm?: ReturnType<typeof makeWindowManager>,
 *   connect?: typeof openA11yBus, read?: typeof makeReader }} [opts]
 *   `a11y`: encender la accesibilidad del escritorio mientras haya alguien mirando (por
 *   defecto sí). Se deja como estaba al irse el último. `wm`, `connect` y `read`, para las pruebas.
 * @returns {Readonly<Desktop>}
 */
export function makeDesktop (opts = {}) {
  const log = opts.log || (() => {})
  const wm = opts.wm || makeWindowManager({ log })
  /** @type {Awaited<ReturnType<typeof openA11yBus>> | null} */
  let conn = null
  /** @type {ReturnType<typeof makeReader> | null} */
  let reader = null
  /** @type {{ IsEnabled: boolean, ScreenReaderEnabled: boolean } | null} */
  let a11yBefore = null
  /** @type {Scene} */
  let scene = { seq: 0, screen: { w: 0, h: 0 }, wins: [], nodes: [] }
  /** @type {Map<number, { key: string, app: string, nodes: Node[] }>} lo leído de cada ventana */
  const perWin = new Map()
  /** @type {Map<number, import('./atspi.js').Font | undefined>} la letra común de cada ventana */
  const fonts = new Map()
  /** @type {Set<(p: Patch) => void>} */
  const watchers = new Set()
  /** @type {Map<string, number>} el proceso de cada app, por su nombre en el bus */
  const pids = new Map()
  /** @type {Map<number, number>} el proceso de cada ventana sin accesibilidad (por su id de nodo) */
  const synthPids = new Map()
  /** @type {import('./wm.js').WindowsNow | null} lo último que dijo el gestor de ventanas */
  let managed = null
  /** @type {Map<number, string>} ventana de la escena → la del gestor, solo si no hay duda */
  let clientIds = new Map()
  /** @type {Map<string, number>} ventana del gestor → su id en la escena: minimizada sigue siendo la misma */
  const sceneIds = new Map()
  /** @type {Set<string>} apps (su nombre en el bus) con algo nuevo */
  const dirtyApps = new Set()
  let fullDue = true
  /** @type {ReturnType<typeof setTimeout> | null} */
  let settle = null
  /** @type {ReturnType<typeof setInterval>[]} */
  let timers = []
  /** @type {Promise<void>} las lecturas van de una en una */
  let running = Promise.resolve()
  /** @type {Promise<void> | null} */
  let starting = null

  async function start () {
    conn = await (opts.connect || openA11yBus)()
    reader = (opts.read || makeReader)(conn.bus)
    if (opts.a11y !== false) {
      try { a11yBefore = await setA11y(conn.session, true) } catch (e) { log(`could not turn accessibility on: ${/** @type {Error} */ (e).message}`) }
    }
    await listen(conn.bus)
    timers = [
      setInterval(() => schedule(false), WINDOWS_MS),
      setInterval(() => { fullDue = true; schedule(false) }, FULL_MS)
    ]
    for (const t of timers) t.unref?.()
    fullDue = true
    await refresh()
  }

  /**
   * Pide los eventos a las apps. AT-SPI solo los emite si alguien los pidió al registro; la
   * firma de `RegisterEvent` cambió (antes un argumento, desde at-spi2-core 2.34 tres): se
   * prueba la nueva y, si el registro no la conoce, la vieja. No es un repliegue que tape
   * nada: si ninguna entra, se dice, y la red de seguridad (`FULL_MS`) sigue leyendo.
   * @param {import('@dotrino/proxy-client/dbus').DBusConnection} bus
   */
  async function listen (bus) {
    const reg = { destination: 'org.a11y.atspi.Registry', path: '/org/a11y/atspi/registry', iface: 'org.a11y.atspi.Registry', member: 'RegisterEvent' }
    for (const ev of ['object:', 'window:']) {
      try { await bus.call({ ...reg, signature: 'sass', body: [ev, [], ''] }) } catch (_) {
        try { await bus.call({ ...reg, signature: 's', body: [ev] }) } catch (e) { log(`no accessibility events (${ev}): ${/** @type {Error} */ (e).message}; reading every ${FULL_MS / 1000} s`) }
      }
    }
    await bus.addMatch("type='signal',interface='org.a11y.atspi.Event.Object'")
    await bus.addMatch("type='signal',interface='org.a11y.atspi.Event.Window'")
    bus.onSignal((m) => {
      if (!m.sender || !m.iface?.startsWith('org.a11y.atspi.Event.')) return
      // Un cambio de ventana (crear, cerrar, activar) cambia la lista: lectura entera.
      if (m.iface === 'org.a11y.atspi.Event.Window') fullDue = true
      else dirtyApps.add(m.sender)
      if (!settle) settle = setTimeout(() => { settle = null; schedule(true) }, SETTLE_MS)
    })
  }

  /** @param {boolean} _fromEvent */
  function schedule (_fromEvent) {
    if (!watchers.size) return
    running = running.then(refresh).catch((e) => log(`could not read the desktop: ${e.message}`))
  }

  /** Lee lo que haga falta y avisa con el parche, si cambió algo. */
  async function refresh () {
    if (!reader) return
    const rd = reader
    const [all, now] = await Promise.all([rd.windows(), wm.read()])
    managed = now
    /** @type {Map<number, number>} el proceso de cada ventana */
    const pidOfWin = new Map()
    for (const w of all) {
      let pid = pids.get(w.ref[0])
      if (pid == null) { try { pid = await rd.pidOf(w.id) } catch (_) { pid = -1 } pids.set(w.ref[0], pid) }
      pidOfWin.set(w.id, pid)
    }
    const pidOf = (/** @type {number} */ id) => pidOfWin.get(id) ?? -1

    const clients = now ? now.windows : []
    const pairs = matchWindows(all.map((w) => ({ id: w.id, pid: pidOf(w.id), name: w.name, x: w.ext[0], y: w.ext[1], w: w.ext[2], h: w.ext[3] })), clients, clientIds)
    clientIds = new Map(pairs)
    /** @type {Map<number, ClientWindow>} lo que dice el gestor de cada ventana de la escena */
    const clientOf = new Map()
    for (const c of clients) for (const [id, x] of pairs) if (x === c.window) { clientOf.set(id, c); sceneIds.set(x, id) }
    for (const x of sceneIds.keys()) if (!clients.some((c) => c.window === x)) sceneIds.delete(x)
    // Hay apps que siguen diciendo que se ve una ventana minimizada: manda el gestor.
    // Y hay programas (xfwm4) con una ventana interna fuera de la pantalla, que nadie ha visto nunca.
    const nowhere = (/** @type {typeof all[number]} */ { ext: [x, y, w, h] }) => !!now && (x + w <= 0 || y + h <= 0 || x >= now.screen.w || y >= now.screen.h)
    const wins = all.filter((w) => { const c = clientOf.get(w.id); return c ? !c.min : !nowhere(w) })

    // Cuál está activa lo dice el gestor de ventanas si se le puede preguntar: la accesibilidad
    // la informa mal (una app de Electron se queda «activa» para siempre). Si dice que ninguna,
    // ninguna.
    const real = now && now.active
    if (now) {
      // Sin pareja segura (dos ventanas iguales), la de título más largo que case: una sola.
      const act = real && (wins.find((w) => pairs.get(w.id) === real.window) ||
        wins.filter((w) => !pairs.has(w.id) && pidOf(w.id) === real.pid && sameTitle(real.title, w.name)).sort((a, b) => b.name.length - a.name.length)[0])
      for (const w of wins) w.active = w === act
    }
    wins.sort((a, b) => Number(a.active) - Number(b.active))

    // LAS VENTANAS SIN ACCESIBILIDAD (la Terminal de Dotrino, un juego) no salen en la lista de
    // AT-SPI: se toman del gestor de ventanas, cada una como un hueco entero con su sitio y su
    // título, que lleva vídeo. Las de debajo van primero; la activa, encima de todo. LAS
    // MINIMIZADAS van en la lista sin nodos: están para poder recuperarlas.
    const paired = new Set(pairs.values())
    // De un proceso con ventanas sin emparejar no se sabe si esta es otra o es una de esas.
    const unsure = new Set(all.filter((w) => !pairs.has(w.id)).map((w) => pidOf(w.id)))
    const anyActive = wins.some((w) => w.active)
    synthPids.clear()
    /** @type {ClientWindow[]} */
    const minimized = []
    /** @type {Node[]} */
    const below = []
    /** @type {Node | null} la ventana activa cuando no publica accesibilidad */
    let synth = null
    /** El id de una ventana que solo conoce el gestor. @param {ClientWindow} c */
    const idFor = (c) => {
      const id = sceneIds.get(c.window) ?? rd.idOf([':x11', `/window/${c.window}`])
      synthPids.set(id, c.pid); clientOf.set(id, c); clientIds.set(id, c.window)
      return id
    }
    for (const c of clients) {
      if (c.min) {
        if (c.shown && (paired.has(c.window) || !unsure.has(c.pid))) minimized.push(c)
        continue
      }
      const active = !anyActive && c.window === real?.window
      if (paired.has(c.window) || c.w <= 0 || c.h <= 0 || !(active || (c.shown && !unsure.has(c.pid)))) continue
      /** @type {Node} */
      const hole = { id: idFor(c), p: 0, r: 'frame', n: c.title, x: c.x, y: c.y, w: c.w, h: c.h, s: active ? 'a' : '', hole: 1 }
      if (active) synth = hole; else below.push(hole)
    }

    const full = fullDue
    fullDue = false
    const dirty = new Set(dirtyApps)
    dirtyApps.clear()
    const alive = new Set(wins.map((w) => w.id))
    for (const id of perWin.keys()) if (!alive.has(id)) { perWin.delete(id); fonts.delete(id) }
    await Promise.all(wins.map(async (w) => {
      const key = w.ext.join(',') + (w.active ? 'a' : '') + w.name
      const had = perWin.get(w.id)
      if (!full && had && had.key === key && !dirty.has(w.app) && !dirty.has(w.ref[0])) return
      const got = await rd.walkWindow(w.ref, { x: w.ext[0], y: w.ext[1], w: w.ext[2], h: w.ext[3] })
      if (got.length) fonts.set(w.id, shareFont(got, fonts.get(w.id)))
      perWin.set(w.id, { key, app: w.ref[0], nodes: got })
    }))
    /** @type {Node[]} */
    const nodes = [...below]
    for (const w of wins) { const p = perWin.get(w.id); if (p) nodes.push(...p.nodes) }
    if (synth) nodes.push(synth)
    /** @param {number} id @param {string} app @param {string} name @param {boolean} active @returns {import('./scene.js').Win} */
    const entry = (id, app, name, active) => {
      const c = clientOf.get(id)
      return { id, app, name, active, ...(c && { can: c.can, ...(c.min && { min: true }), ...(c.max && { max: true }), ...(c.modal && { modal: true }) }) }
    }
    /** @type {Scene} */
    const next = {
      seq: scene.seq + 1,
      screen: now ? now.screen : screenOf(wins),
      wins: [...minimized.map((c) => { const id = idFor(c); return entry(id, scene.wins.find((w) => w.id === id)?.app || c.title, c.title, false) }),
        ...below.map((n) => entry(n.id, n.n || '', n.n || '', false)),
        ...wins.map((w) => entry(w.id, w.app, w.name, w.active)),
        ...(synth ? [entry(synth.id, synth.n || '', synth.n || '', true)] : [])],
      nodes
    }
    const patch = diff(scene, next)
    if (!patch) return
    scene = next
    for (const fn of watchers) { try { fn(patch) } catch (_) {} }
  }

  /** @type {Desktop['command']} */
  async function command (id, op, to) {
    const win = scene.wins.find((w) => w.id === id)
    if (!win) throw fail('window-not-found', `no window ${id} in the scene`)
    if (!managed) throw fail('no-window-manager', 'this machine has no window manager that takes orders')
    const at = scene.nodes.find((n) => n.id === id)
    let client = clientIds.get(id)
    if (!client && op === 'raise') {
      // Traer al frente la que no era no rompe nada: para eso basta con la que más se parece.
      const pid = await pidOf(id)
      client = pickWindow(managed.windows.filter((c) => c.pid === pid).map((c) => ({ ...c, id: c.window, name: c.title })), win.name, at) || undefined
      if (!client) throw fail('window-not-found', `no window like "${win.name.slice(0, 60)}" in process ${pid}`)
    }
    if (!client) throw fail('not-allowed', `not sure which window ${id} is: two look the same`)
    let by
    if (op === 'move') {
      if (!at || !to) throw fail('not-allowed', 'only a visible window can be moved')
      const { w, h } = managed.screen
      by = {
        dx: Math.round(Math.min(w - GRIP, Math.max(GRIP - at.w, to.x))) - at.x,
        dy: Math.round(Math.min(h - GRIP, Math.max(0, to.y))) - at.y
      }
    }
    await wm.command(client, op, by)
    fullDue = true
    setTimeout(() => schedule(false), COMMAND_MS).unref()
  }

  /**
   * El proceso de la app de un nodo: el de una ventana sin accesibilidad lo sabe el gestor de
   * ventanas; el resto, el bus de accesibilidad.
   * @param {number} id
   */
  async function pidOf (id) {
    const p = synthPids.get(id)
    if (p != null) return p
    if (!reader) throw fail('not-watching', 'nobody is watching')
    return reader.pidOf(id)
  }

  async function stop () {
    for (const t of timers) clearInterval(t)
    timers = []
    if (settle) { clearTimeout(settle); settle = null }
    if (conn && a11yBefore) { try { await restoreA11y(conn.session, a11yBefore) } catch (_) {} }
    a11yBefore = null
    conn?.bus.close(); conn?.session.close()
    wm.close()
    conn = null; reader = null; managed = null
    perWin.clear(); fonts.clear(); clientIds.clear(); sceneIds.clear()
    scene = { seq: scene.seq, screen: { w: 0, h: 0 }, wins: [], nodes: [] }
  }

  return {
    /**
     * Empieza a mirar. Devuelve la escena de ahora y, después, cada parche llega a `onPatch`.
     * El primero que mira enciende la lectura; al irse el último se apaga (`unwatch`).
     * @param {(p: Patch) => void} onPatch
     * @returns {Promise<{ scene: Scene, unwatch: () => void }>}
     */
    async watch (onPatch) {
      if (!conn) { starting ||= start().finally(() => { starting = null }); await starting }
      await running
      watchers.add(onPatch)
      const unwatch = () => {
        watchers.delete(onPatch)
        if (!watchers.size) running = running.then(stop)
      }
      return { scene, unwatch }
    },
    /** Cuántos miran ahora: el agente no se reinicia para actualizarse mientras haya alguien. */
    get watching () { return watchers.size },
    /** La escena de ahora (la última leída). */
    get scene () { return scene },
    pidOf,
    get manages () { return !!managed },
    command,
    /** El lector, para actuar (clic, teclas). `null` si nadie mira. */
    get reader () { return reader },
    stop
  }
}
