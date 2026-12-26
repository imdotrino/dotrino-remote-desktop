// El escritorio (desktop.js) con accesibilidad y gestor de ventanas de mentira: cómo se juntan las
// dos listas, qué pasa con las minimizadas y a qué ventana va cada orden.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeDesktop } from '../desktop.js'

const at = { x: 100, y: 50, w: 600, h: 400 }
const client = (window, title, o = {}) => ({ window, pid: 7, title, ...at, shown: true, min: false, max: false, modal: false, can: ['close', 'minimize', 'maximize', 'move'], ...o })
const appWin = (id, name, o = {}) => ({ ref: [':1', `/${id}`], id, app: 'app', name, active: false, ext: [at.x, at.y, at.w, at.h], ...o })

async function desk ({ apps, windows, active = null, managed = true }) {
  const state = { apps, windows, active, managed }
  const orders = []
  const ids = new Map()
  const reader = {
    windows: async () => state.apps.map((w) => ({ ...w })),
    pidOf: async () => 7,
    walkWindow: async (ref, r) => { const w = state.apps.find((w) => w.ref === ref || w.ref[1] === ref[1]); return [{ id: w.id, p: 0, r: 'frame', n: w.name, ...r }, { id: w.id * 100, p: w.id, r: 'label', n: 'Hola', ...r, h: 20 }] },
    idOf: ([, path]) => { if (!ids.has(path)) ids.set(path, 900 + ids.size); return ids.get(path) }
  }
  const conn = { call: async () => [], addMatch: async () => {}, onSignal () {}, close () {} }
  const d = makeDesktop({
    a11y: false,
    connect: async () => ({ bus: conn, session: conn }),
    read: () => reader,
    wm: { read: async () => (state.managed ? { windows: state.windows, active: state.windows.find((w) => w.window === state.active) || null, screen: { w: 1600, h: 1000 } } : null), command: async (...a) => { orders.push(a) }, close () {} }
  })
  let changed = () => {}
  const { unwatch } = await d.watch(() => changed())
  /** Cambia el escritorio y espera a que se note. */
  const change = (o) => new Promise((resolve, reject) => {
    // La conexión de mentira no mantiene vivo el proceso y los temporizadores de desktop.js van
    // con unref(): este lo sostiene mientras se espera (Node 20 terminaba antes del aviso).
    const limit = setTimeout(() => reject(new Error('the desktop did not report the change within 5 s')), 5000)
    changed = () => { clearTimeout(limit); resolve() }
    Object.assign(state, o)
  })
  return { d, orders, change, unwatch }
}

test('cada ventana lleva lo que permite, y la activa la dice el gestor', async () => {
  const { d, unwatch } = await desk({ apps: [appWin(1, 'Nota', { active: true }), appWin(2, 'Aviso')], windows: [client('a', 'Nota', { max: true }), client('b', 'Aviso', { modal: true, can: ['close'] })], active: 'b' })
  assert.equal(d.manages, true)
  assert.deepEqual(d.scene.wins, [
    { id: 1, app: 'app', name: 'Nota', active: false, can: ['close', 'minimize', 'maximize', 'move'], max: true },
    { id: 2, app: 'app', name: 'Aviso', active: true, can: ['close'], modal: true }
  ])
  assert.deepEqual(d.scene.screen, { w: 1600, h: 1000 })
  unwatch()
})

test('sin gestor de ventanas todo sigue como antes: la accesibilidad y ninguna orden', async () => {
  const { d, unwatch, orders } = await desk({ apps: [appWin(1, 'Nota', { active: true })], windows: [], managed: false })
  assert.equal(d.manages, false)
  assert.deepEqual(d.scene.wins, [{ id: 1, app: 'app', name: 'Nota', active: true }])
  assert.deepEqual(d.scene.screen, { w: 700, h: 450 })
  await assert.rejects(() => d.command(1, 'close'), { code: 'no-window-manager' })
  assert.deepEqual(orders, [])
  unwatch()
})

test('si el gestor dice que ninguna está activa, ninguna; y lo que está fuera de la pantalla no sale', async () => {
  const internal = appWin(9, '', { active: true, ext: [-1000, -1000, 5, 5] })
  const { d, change, unwatch } = await desk({ apps: [internal, appWin(1, 'Nota', { active: true })], windows: [client('a', 'Nota')] })
  assert.deepEqual(d.scene.wins.map((w) => [w.id, w.active, !!w.can]), [[1, false, true]])
  // Una ventana de verdad que se quedó fuera sí sale: hay que poder moverla.
  const far = { x: 5000, y: 50 }
  await change({ apps: [appWin(1, 'Nota', { ext: [far.x, far.y, at.w, at.h] })], windows: [client('a', 'Nota', far)] })
  assert.deepEqual(d.scene.wins.map((w) => [w.id, !!w.can]), [[1, true]])
  unwatch()
})

test('al minimizarla sigue en la lista, con el mismo id y sin nodos; y se recupera', async () => {
  const nota = client('a', 'Nota')
  const { d, change, unwatch, orders } = await desk({ apps: [appWin(1, 'Nota')], windows: [nota], active: 'a' })
  await change({ apps: [], windows: [{ ...nota, min: true, can: ['close'] }], active: null })
  assert.deepEqual(d.scene.wins, [{ id: 1, app: 'app', name: 'Nota', active: false, can: ['close'], min: true }])
  assert.deepEqual(d.scene.nodes, [])
  await d.command(1, 'restore')
  assert.deepEqual(orders.at(-1).slice(0, 2), ['a', 'restore'])
  await assert.rejects(() => d.command(1, 'move', { x: 0, y: 0 }), { code: 'not-allowed' })
  unwatch()
})

test('una app que sigue diciendo que se ve una ventana minimizada: manda el gestor', async () => {
  const { d, unwatch } = await desk({ apps: [appWin(1, 'Nota')], windows: [client('a', 'Nota', { min: true, can: ['close'] })] })
  assert.deepEqual([d.scene.wins.length, d.scene.wins[0].min, d.scene.nodes.length], [1, true, 0])
  unwatch()
})

test('una ventana sin accesibilidad es un hueco entero, y también se le dan órdenes', async () => {
  const { d, unwatch, orders } = await desk({ apps: [], windows: [client('a', 'Juego', { pid: 8 }), client('p', 'Panel', { pid: 9, shown: false })], active: 'a' })
  assert.deepEqual(d.scene.wins.map((w) => [w.name, w.active]), [['Juego', true]])
  assert.equal(d.scene.nodes[0].hole, 1)
  await d.command(d.scene.wins[0].id, 'close')
  assert.deepEqual(orders[0].slice(0, 2), ['a', 'close'])
  unwatch()
})

test('dos ventanas iguales: no se cierra ninguna por si acaso, pero se puede traer una al frente', async () => {
  const { d, unwatch, orders } = await desk({ apps: [appWin(1, 'Nota'), appWin(2, 'Nota')], windows: [client('a', 'Nota'), client('b', 'Nota')], active: 'a' })
  assert.equal(d.scene.wins.length, 2)
  assert.equal(d.scene.wins.some((w) => w.can), false)
  await assert.rejects(() => d.command(1, 'close'), { code: 'not-allowed' })
  assert.deepEqual(orders, [])
  await d.command(1, 'raise')
  assert.equal(orders[0][1], 'raise')
  unwatch()
})

test('mover: por lo que se desplaza la esquina, y siempre queda de dónde cogerla', async () => {
  const { d, unwatch, orders } = await desk({ apps: [appWin(1, 'Nota')], windows: [client('a', 'Nota')], active: 'a' })
  await d.command(1, 'move', { x: 300, y: 200 })
  await d.command(1, 'move', { x: 9000, y: 9000 })
  await d.command(1, 'move', { x: -9000, y: -9000 })
  assert.deepEqual(orders.map((o) => o[2]), [{ dx: 200, dy: 150 }, { dx: 1420, dy: 870 }, { dx: -620, dy: -50 }])
  unwatch()
})
