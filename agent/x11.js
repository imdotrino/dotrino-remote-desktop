/**
 * x11.js — lo justo del protocolo X11 para hablar con el gestor de ventanas: leer propiedades y
 * geometrías, y mandarle mensajes (EWMH). Sin dependencias, como el cliente D-Bus del pilar: un
 * `.node` no se instala en cualquier máquina, y `xprop`/`xdotool` son un proceso por ventana.
 *
 * A propósito NO sabe matar clientes (`KillClient`) ni destruir ventanas: cerrar es siempre
 * pedírselo a la app (wm.js).
 */
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'

/** Los códigos de las peticiones que se usan. */
const OP = { GetGeometry: 14, InternAtom: 16, GetAtomName: 17, GetProperty: 20, SendEvent: 25, TranslateCoordinates: 40 }
/** Un servidor X que no contesta no puede dejar colgada la lectura del escritorio. */
const REPLY_MS = 3000
const COOKIE = 'MIT-MAGIC-COOKIE-1'

/** @typedef {import('./scene.js').Rect} Rect */
/**
 * @typedef {object} XConnection
 * @property {number} root
 * @property {{ w: number, h: number }} screen  el tamaño del escritorio entero (todos los monitores)
 * @property {(window: number, name: string) => Promise<number[]>} numbers  una propiedad de 32 bits (vacía si no está)
 * @property {(window: number, name: string) => Promise<string[]>} atoms  una lista de átomos, por su nombre
 * @property {(window: number, name: string) => Promise<string>} text
 * @property {(window: number) => Promise<Rect>} geometry  en coordenadas de la pantalla
 * @property {(window: number, type: string, data: (number | string)[]) => Promise<void>} message  un
 *   ClientMessage a la raíz, que es como se le piden las cosas al gestor; un texto va como átomo
 * @property {boolean} closed
 * @property {() => void} close
 */

/**
 * Las partes de `DISPLAY`: `:0`, `:0.0`, `unix:0`, `máquina:10.0`.
 * @param {string} display
 * @returns {{ host: string, number: number } | null}  `host` vacío = el socket de esta máquina
 */
export function parseDisplay (display) {
  const m = /^(.*):(\d+)(?:\.\d+)?$/.exec(display)
  return m ? { host: m[1] === 'unix' ? '' : m[1], number: Number(m[2]) } : null
}

/**
 * La cookie de esa pantalla en un archivo `.Xauthority`. Prefiere la de esta máquina.
 * @param {Buffer} buf @param {number} number @param {string} [host]
 * @returns {Buffer | null}
 */
export function cookieOf (buf, number, host = os.hostname()) {
  /** @type {Buffer | null} */
  let any = null
  for (let i = 2; i < buf.length;) {
    /** @returns {Buffer} */
    const field = () => {
      if (i + 2 > buf.length) { i = buf.length; return Buffer.alloc(0) }
      const n = buf.readUInt16BE(i); i += 2 + n
      return buf.subarray(i - n, i)
    }
    const [addr, num, name, data] = [field(), field(), field(), field()]
    i += 2 // la familia de la entrada siguiente
    if (name.toString() !== COOKIE || (num.length && num.toString() !== String(number))) continue
    if (addr.toString() === host) return data
    any ||= data
  }
  return any
}

/** La cookie del usuario para esa pantalla. Sin archivo no hay cookie (y X puede no pedirla). @param {number} number */
function userCookie (number) {
  try {
    return cookieOf(readFileSync(process.env.XAUTHORITY || path.join(os.homedir(), '.Xauthority')), number)
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null
    throw e
  }
}

/** @param {number} n */
const pad4 = (n) => (n + 3) & ~3
/** @param {number[]} v */
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4)); return b }

/**
 * Abre la conexión con el servidor X. Lanza `no-x11` si no se puede (sin DISPLAY, sin permiso).
 * @param {string} [display]
 * @returns {Promise<XConnection>}
 */
export async function openX (display = process.env.DISPLAY || '') {
  const no = (/** @type {string} */ why) => Object.assign(new Error(`cannot open the X display "${display}": ${why}`), { code: 'no-x11' })
  const where = parseDisplay(display)
  if (!where) throw no('bad DISPLAY')
  const socket = where.host ? net.connect(6000 + where.number, where.host) : net.connect(`/tmp/.X11-unix/X${where.number}`)
  /** @type {Map<number, { resolve: (b: Buffer) => void, reject: (e: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
  const waiting = new Map()
  let closed = false
  let seq = 0
  let buf = Buffer.alloc(0)
  let root = 0
  const screen = { w: 0, h: 0 }

  /** @type {(v?: void) => void} */
  let ready = () => {}
  /** @type {(e: Error) => void} */
  let refused = () => {}
  const up = new Promise((/** @type {(v?: void) => void} */ resolve, reject) => { ready = resolve; refused = reject })
  const setupTimer = setTimeout(() => { refused(no('no answer')); socket.destroy() }, REPLY_MS)

  socket.on('error', (e) => refused(no(e.message)))
  socket.on('close', () => {
    closed = true
    refused(no('connection closed'))
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(no('connection closed')) }
    waiting.clear()
  })
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    if (!root) {
      if (buf.length < 8) return
      const len = 8 + buf.readUInt16LE(6) * 4
      if (buf.length < len) return
      if (buf[0] !== 1) { refused(no('not authorized')); socket.destroy(); return }
      // Tras el fabricante y los formatos viene la primera pantalla: su raíz y su tamaño.
      const at = 40 + pad4(buf.readUInt16LE(24)) + buf[29] * 8
      root = buf.readUInt32LE(at); screen.w = buf.readUInt16LE(at + 20); screen.h = buf.readUInt16LE(at + 22)
      buf = buf.subarray(len)
      ready()
    }
    while (buf.length >= 32) {
      const len = buf[0] === 1 ? 32 + buf.readUInt32LE(4) * 4 : 32
      if (buf.length < len) return
      const m = Buffer.from(buf.subarray(0, len))
      buf = buf.subarray(len)
      const w = m[0] <= 1 ? waiting.get(m.readUInt16LE(2)) : undefined
      if (!w) continue // un evento, o el error de algo que no espera respuesta
      waiting.delete(m.readUInt16LE(2))
      clearTimeout(w.timer)
      if (m[0] === 1) w.resolve(m)
      else w.reject(Object.assign(new Error(`X11 error ${m[1]}`), { code: 'x11-error' }))
    }
  })

  const cookie = userCookie(where.number)
  const hello = Buffer.alloc(12 + (cookie ? pad4(COOKIE.length) + pad4(cookie.length) : 0))
  hello[0] = 0x6c // little-endian
  hello.writeUInt16LE(11, 2)
  if (cookie) {
    hello.writeUInt16LE(COOKIE.length, 6); hello.writeUInt16LE(cookie.length, 8)
    hello.write(COOKIE, 12, 'latin1'); cookie.copy(hello, 12 + pad4(COOKIE.length))
  }
  socket.write(hello)
  try { await up } finally { clearTimeout(setupTimer) }
  // El agente vive de sus otras conexiones: esta no lo mantiene despierto.
  socket.unref()

  /** @param {number} op @param {number} detail @param {Buffer} body */
  function send (op, detail, body) {
    const head = Buffer.alloc(4)
    head[0] = op; head[1] = detail; head.writeUInt16LE(1 + body.length / 4, 2)
    seq = (seq + 1) & 0xffff
    socket.write(Buffer.concat([head, body]))
    return seq
  }
  /** @param {number} op @param {number} detail @param {Buffer} body @returns {Promise<Buffer>} */
  function ask (op, detail, body) {
    if (closed) return Promise.reject(no('connection closed'))
    return new Promise((resolve, reject) => {
      const id = send(op, detail, body)
      const timer = setTimeout(() => { waiting.delete(id); reject(no('no answer')) }, REPLY_MS)
      waiting.set(id, { resolve, reject, timer })
    })
  }

  /** @type {Map<string, Promise<number>>} */
  const atomIds = new Map()
  /** @type {Map<number, string>} */
  const atomNames = new Map()
  /** @param {string} name */
  function atom (name) {
    let id = atomIds.get(name)
    if (!id) {
      const body = Buffer.alloc(4 + pad4(name.length))
      body.writeUInt16LE(name.length, 0); body.write(name, 4, 'latin1')
      id = ask(OP.InternAtom, 0, body).then((m) => { const v = m.readUInt32LE(8); atomNames.set(v, name); return v })
      atomIds.set(name, id)
      id.catch(() => atomIds.delete(name))
    }
    return id
  }
  /** @param {number} id */
  async function atomName (id) {
    let name = atomNames.get(id)
    if (name == null) {
      const m = await ask(OP.GetAtomName, 0, u32(id))
      name = m.subarray(32, 32 + m.readUInt16LE(8)).toString('latin1')
      atomNames.set(id, name)
    }
    return name
  }
  /** @param {number} window @param {string} name @returns {Promise<{ format: number, data: Buffer }>} */
  async function property (window, name) {
    const m = await ask(OP.GetProperty, 0, u32(window, await atom(name), 0, 0, 1 << 16))
    return { format: m[1], data: m.subarray(32, 32 + m.readUInt32LE(16) * m[1] / 8) }
  }
  /** @param {number} window @param {string} name */
  async function numbers (window, name) {
    const { format, data } = await property(window, name)
    return format === 32 ? Array.from({ length: data.length / 4 }, (_, i) => data.readUInt32LE(i * 4)) : []
  }

  return {
    root,
    screen,
    numbers,
    atoms: async (window, name) => Promise.all((await numbers(window, name)).map(atomName)),
    text: async (window, name) => (await property(window, name)).data.toString('utf8').replace(/\0+$/, ''),
    async geometry (window) {
      const [g, t] = await Promise.all([ask(OP.GetGeometry, 0, u32(window)), ask(OP.TranslateCoordinates, 0, u32(window, root, 0))])
      return { x: t.readInt16LE(12), y: t.readInt16LE(14), w: g.readUInt16LE(16), h: g.readUInt16LE(18) }
    },
    async message (window, type, data) {
      const values = await Promise.all(data.map((v) => (typeof v === 'string' ? atom(v) : v)))
      const event = Buffer.alloc(32)
      event[0] = 33; event[1] = 32 // ClientMessage, de 32 bits
      event.writeUInt32LE(window, 4); event.writeUInt32LE(await atom(type), 8)
      values.forEach((v, i) => event.writeUInt32LE(v >>> 0, 12 + i * 4))
      // SubstructureRedirect | SubstructureNotify: quien lo recibe es el gestor de ventanas.
      if (closed) throw no('connection closed')
      send(OP.SendEvent, 0, Buffer.concat([u32(root, 0x180000), event]))
    },
    get closed () { return closed },
    close: () => { socket.destroy() }
  }
}
