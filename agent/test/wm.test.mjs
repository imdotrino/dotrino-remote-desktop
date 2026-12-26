// El gestor de ventanas (wm.js) con un servidor X de mentira: qué ventanas hay, qué permiten, qué se
// les manda, y que nunca se da una orden a una ventana de la que no se está seguro.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeWindowManager, matchWindows, traitsOf, WINDOW_OPS } from '../wm.js'
import { cookieOf, parseDisplay } from '../x11.js'

const NORMAL = '_NET_WM_WINDOW_TYPE_NORMAL'
const ALL = ['CLOSE', 'MINIMIZE', 'MAXIMIZE_VERT', 'MAXIMIZE_HORZ', 'MOVE'].map((a) => '_NET_WM_ACTION_' + a)
const props = (o = {}) => ({ types: [NORMAL], states: [], actions: ALL, protocols: ['WM_DELETE_WINDOW'], ...o })

/** Un X con esas ventanas; `sent`, lo que se le pidió al gestor. */
function fakeX (wins, { active = 0, manager = true } = {}) {
  const sent = []
  const atoms = { _NET_WM_WINDOW_TYPE: 'types', _NET_WM_STATE: 'states', _NET_WM_ALLOWED_ACTIONS: 'actions', WM_PROTOCOLS: 'protocols' }
  const x = {
    root: 1,
    screen: { w: 1600, h: 1000 },
    closed: false,
    close () { x.closed = true },
    async numbers (id, name) {
      if (name === '_NET_SUPPORTING_WM_CHECK') return manager ? [99] : []
      if (name === '_NET_CLIENT_LIST') return Object.keys(wins).map(Number)
      if (name === '_NET_ACTIVE_WINDOW') return [active]
      return [wins[id].pid]
    },
    async atoms (id, name) { return wins[id][atoms[name]] },
    async text (id, name) { return name === '_NET_WM_NAME' ? wins[id].title : '' },
    async geometry (id) { return wins[id].at },
    async message (id, type, data) { sent.push([id, type, ...data]) }
  }
  return { sent, wm: makeWindowManager({ session: 'x11', open: async () => x }) }
}
const at = { x: 100, y: 50, w: 600, h: 400 }

test('read: the windows, what each allows, and which one is active', async () => {
  const { wm } = fakeX({
    100: { pid: 7, title: 'Nota', at, ...props() },
    200: { pid: 8, title: 'Panel', at, ...props({ types: ['_NET_WM_WINDOW_TYPE_DOCK'] }) },
    300: { pid: 9, title: 'Guardar', at, ...props({ types: ['_NET_WM_WINDOW_TYPE_DIALOG'], states: ['_NET_WM_STATE_MODAL'], actions: ['_NET_WM_ACTION_CLOSE'] }) }
  }, { active: 300 })
  const now = await wm.read()
  assert.deepEqual(now.windows[0], { window: '100', pid: 7, title: 'Nota', ...at, shown: true, min: false, max: false, modal: false, can: ['close', 'minimize', 'maximize', 'move'] })
  assert.equal(now.windows[1].shown, false)
  assert.deepEqual(now.windows[1].can, [], 'the panel takes no orders')
  assert.deepEqual([now.active.window, now.active.modal, now.active.can], ['300', true, ['close']])
  assert.deepEqual(now.screen, { w: 1600, h: 1000 })
})

test('traitsOf: what would do nothing is not offered', () => {
  const max = traitsOf(props({ states: ['_NET_WM_STATE_MAXIMIZED_VERT', '_NET_WM_STATE_MAXIMIZED_HORZ'] }))
  assert.deepEqual([max.max, max.can], [true, ['close', 'minimize']])
  const min = traitsOf(props({ states: ['_NET_WM_STATE_HIDDEN'] }))
  assert.deepEqual([min.min, min.shown, min.can], [true, true, ['close']])
  assert.equal(traitsOf(props({ states: ['_NET_WM_STATE_MAXIMIZED_VERT'] })).max, false, 'half a screen is not maximised')
  assert.equal(traitsOf(props({ states: ['_NET_WM_STATE_SKIP_TASKBAR'] })).shown, false)
  assert.equal(traitsOf(props({ types: [] })).shown, true)
})

test('a window that does not know the normal close does not offer it: the manager would kill the app', async () => {
  const { wm, sent } = fakeX({ 100: { pid: 7, title: 'Juego', at, ...props({ protocols: [] }) } })
  assert.equal((await wm.read()).windows[0].can.includes('close'), false)
  await assert.rejects(() => wm.command('100', 'close'), { code: 'not-allowed' })
  assert.deepEqual(sent, [])
})

test('command: each order is the message a taskbar sends', async () => {
  const { wm, sent } = fakeX({
    100: { pid: 7, title: 'Nota', at, ...props() },
    200: { pid: 7, title: 'Grande', at, ...props({ states: ['_NET_WM_STATE_MAXIMIZED_VERT', '_NET_WM_STATE_MAXIMIZED_HORZ'] }) },
    300: { pid: 7, title: 'Guardada', at, ...props({ states: ['_NET_WM_STATE_HIDDEN'] }) }
  })
  await wm.command('100', 'close')
  await wm.command('100', 'minimize')
  await wm.command('100', 'maximize')
  await wm.command('100', 'raise')
  await wm.command('100', 'move', { dx: 30, dy: -20 })
  await wm.command('200', 'restore')
  await wm.command('300', 'restore')
  assert.deepEqual(sent.map((m) => m.slice(0, 2)), [
    [100, '_NET_CLOSE_WINDOW'], [100, 'WM_CHANGE_STATE'], [100, '_NET_WM_STATE'], [100, '_NET_ACTIVE_WINDOW'],
    [100, '_NET_MOVERESIZE_WINDOW'], [200, '_NET_WM_STATE'], [300, '_NET_ACTIVE_WINDOW']
  ])
  assert.deepEqual(sent[2].slice(2), [1, '_NET_WM_STATE_MAXIMIZED_VERT', '_NET_WM_STATE_MAXIMIZED_HORZ', 2])
  assert.deepEqual(sent[4].slice(3), [130, 30])
  assert.equal(sent[5][2], 0)
})

test('command: what is not allowed, gone or impossible fails with its code and sends nothing', async () => {
  const { wm, sent } = fakeX({ 100: { pid: 7, title: 'Aviso', at, ...props({ actions: ['_NET_WM_ACTION_CLOSE'] }) } })
  await assert.rejects(() => wm.command('100', 'minimize'), { code: 'not-allowed' })
  await assert.rejects(() => wm.command('100', 'restore'), { code: 'not-allowed' })
  await assert.rejects(() => wm.command('555', 'close'), { code: 'window-not-found' })
  await assert.rejects(() => fakeX({ 100: { pid: 7, title: '', at, ...props() } }, { manager: false }).wm.command('100', 'close'), { code: 'no-window-manager' })
  assert.deepEqual(sent, [])
})

test('Wayland, no X and no manager: nothing is known, and nothing is tried', async () => {
  let opened = 0
  assert.equal(await makeWindowManager({ session: 'wayland', open: async () => { opened++; throw new Error('no') } }).read(), null)
  assert.equal(opened, 0)
  const said = []
  const none = makeWindowManager({ session: 'x11', log: (m) => said.push(m), open: async () => { throw new Error('no display') } })
  assert.equal(await none.read(), null)
  assert.equal(await none.read(), null)
  assert.equal(said.length, 1, 'said once, not on every read')
  assert.equal(await fakeX({}, { manager: false }).wm.read(), null)
})

const client = (window, title, o = {}) => ({ window, pid: 7, title, ...at, shown: true, min: false, max: false, modal: false, can: [], ...o })
const win = (id, name, o = {}) => ({ id, pid: 7, name, ...at, ...o })

test('matchWindows: by title, also with what Chrome adds to it, and by place', () => {
  assert.deepEqual([...matchWindows([win(1, 'Correo - Google Chrome - Ana'), win(2, 'Nota')], [client('a', 'Nota'), client('b', 'Correo - Google Chrome')])], [[2, 'a'], [1, 'b']])
  assert.deepEqual([...matchWindows([win(1, 'Sin título')], [client('a', 'Otro'), client('b', 'Lejos', { x: 900 })])], [[1, 'a']])
  assert.deepEqual([...matchWindows([win(1, 'Nota')], [client('a', 'Nota', { pid: 8 })])], [], 'another process, never')
})

test('matchWindows: two windows that look the same are not guessed, only remembered', () => {
  const wins = [win(1, 'Nota'), win(2, 'Nota')]
  const clients = [client('a', 'Nota'), client('b', 'Nota')]
  assert.equal(matchWindows(wins, clients).size, 0)
  assert.deepEqual([...matchWindows(wins, clients, new Map([[1, 'b'], [2, 'a']]))], [[1, 'b'], [2, 'a']])
  assert.deepEqual([...matchWindows([win(1, 'Nota'), win(2, 'Nota', { x: 500 })], [client('a', 'Nota', { x: 500 }), client('b', 'Nota')])], [[1, 'b'], [2, 'a']], 'the place tells them apart')
})

test('there is no order that kills', () => {
  assert.deepEqual([...WINDOW_OPS].sort(), ['close', 'maximize', 'minimize', 'move', 'raise', 'restore'])
})

test('x11: DISPLAY and the cookie of that display', () => {
  assert.deepEqual(parseDisplay(':0'), { host: '', number: 0 })
  assert.deepEqual(parseDisplay('caja:10.0'), { host: 'caja', number: 10 })
  assert.equal(parseDisplay(''), null)
  const field = (v) => { const b = Buffer.from(v); const n = Buffer.alloc(2); n.writeUInt16BE(b.length); return Buffer.concat([n, b]) }
  const entry = (host, num, data) => Buffer.concat([Buffer.from([1, 0]), field(host), field(num), field('MIT-MAGIC-COOKIE-1'), field(data)])
  const file = Buffer.concat([entry('otra', '0', 'AAAA'), entry('esta', '1', 'BBBB'), entry('esta', '0', 'CCCC')])
  assert.equal(String(cookieOf(file, 0, 'esta')), 'CCCC')
  assert.equal(String(cookieOf(file, 1, 'esta')), 'BBBB')
  assert.equal(cookieOf(file, 5, 'esta'), null)
})
