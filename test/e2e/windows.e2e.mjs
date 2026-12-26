// Los botones de la ventana y el texto con su letra, en un navegador de verdad con un agente doble.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startPages } from '../fixtures/page.js'

let pages
before(async () => { pages = await startPages() }, { timeout: 180_000 })
after(() => pages?.stop())

const ALL = ['close', 'minimize', 'maximize', 'move']
const NOTE = { id: 1, p: 0, r: 'frame', n: 'Nota', x: 100, y: 60, w: 800, h: 500, s: 'd' }
const win = (o = {}) => ({ id: 1, app: 'editor', name: 'Nota', active: true, can: ALL, ...o })
const scene = (wins, nodes, o = {}) => ({ feat: ['window'], screen: { w: 1600, h: 1000 }, wins, nodes, ...o })
const phone = (s, o = {}) => pages.openDesktop({ scene: s, touch: true, viewport: { width: 360, height: 720 }, ...o })
/** @param {any} d @param {any} change */
const patch = (d, base, change) => d.push({ type: 'patch', base, seq: base + 1, put: [], del: [], ...change })

for (const [locale, names, minimized] of [
  ['es-EC', ['Mover la ventana', 'Minimizar', 'Maximizar', 'Cerrar la ventana'], 'Fotos (minimizada)'],
  ['en-US', ['Move the window', 'Minimize', 'Maximize', 'Close the window'], 'Fotos (minimized)']
]) {
  test(`finger-sized buttons, always in the same place, with their names (${locale})`, { timeout: 60_000 }, async () => {
    const d = await phone(scene([win(), { id: 9, app: 'fotos', name: 'Fotos', active: false, can: ['close'], min: true }], [NOTE]), { locale })
    const boxes = async () => Promise.all(['move', 'minimize', 'maximize', 'close'].map((k) => d.id('win-' + k).boundingBox()))
    const before = await boxes()
    for (const b of before) assert.ok(b.width >= 44 && b.height >= 44 && b.x >= 0 && b.x + b.width <= 360, JSON.stringify(b))
    assert.deepEqual(await d.page.locator('.wbtn').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label'))), names)
    await d.page.locator('.stage').hover()
    await d.page.keyboard.down('Control'); await d.page.mouse.wheel(0, -600); await d.page.keyboard.up('Control')
    assert.deepEqual(await boxes(), before, 'zoom does not move or resize them')
    const [bar, stage] = [await d.id('winbar').boundingBox(), await d.page.locator('.stage').boundingBox()]
    assert.ok(bar.y + bar.height <= stage.y, 'they cover nothing')
    assert.equal(await d.page.locator('.task.min').getAttribute('aria-label'), minimized)
    await d.close()
  })
}

test('each button sends its order, and a minimised window comes back from the taskbar', { timeout: 60_000 }, async () => {
  const d = await phone(scene([{ id: 9, app: 'fotos', name: 'Fotos', active: false, can: ['close'], min: true }, win()], [NOTE]))
  await d.id('win-minimize').tap(); await d.id('win-maximize').tap()
  await patch(d, 1, { wins: [{ id: 9, app: 'fotos', name: 'Fotos', active: false, can: ['close'], min: true }, win({ max: true, can: ['close', 'minimize'] })] })
  assert.equal(await d.id('win-move').isDisabled(), true)
  await d.id('win-restore').tap(); await d.id('win-close').tap(); await d.page.locator('.task.min').tap()
  assert.deepEqual((await d.sent('window')).map((m) => [m.id, m.op]), [[1, 'minimize'], [1, 'maximize'], [1, 'restore'], [1, 'close'], [9, 'restore']])
  assert.deepEqual(await d.sent('raise'), [])
  await d.close()
})

test('what a window does not allow is shown off, and a refusal is said in words', { timeout: 60_000 }, async () => {
  const d = await phone(scene([win({ name: 'Guardar', modal: true, can: ['close', 'move'] })], [NOTE]))
  assert.deepEqual(await d.page.locator('.wbtn:disabled').evaluateAll((l) => l.map((b) => b.dataset.op)), ['minimize', 'maximize'])
  assert.match(await d.id('win-title').innerText(), /Guardar\s+Espera tu respuesta/)
  await d.push({ type: 'fail', code: 'not-allowed', message: 'this window does not allow close' })
  assert.equal(await d.id('desktop-status').innerText(), 'Esa ventana no permite hacer eso.')
  await d.close()
})

test('move: by dragging and with the keyboard; leaving without dragging moves nothing', { timeout: 60_000 }, async () => {
  const d = await pages.openDesktop({ scene: scene([win()], [NOTE]), viewport: { width: 1280, height: 800 } })
  await d.id('win-move').click()
  assert.equal(await d.id('win-move').getAttribute('aria-pressed'), 'true')
  await d.page.keyboard.press('ArrowRight'); await d.page.keyboard.press('ArrowDown'); await d.page.keyboard.press('ArrowDown'); await d.page.keyboard.press('Enter')
  assert.deepEqual(await d.sent('window'), [{ type: 'window', id: 1, op: 'move', x: 120, y: 100 }])
  await d.id('win-move').click(); await d.page.keyboard.press('ArrowLeft'); await d.page.keyboard.press('Escape')
  const layer = d.id('win-move-layer')
  await d.id('win-move').click()
  const b = await layer.boundingBox()
  await d.page.mouse.move(b.x + 400, b.y + 300); await d.page.mouse.down(); await d.page.mouse.up()
  assert.equal((await d.sent('window')).length, 1)
  await d.id('win-move').click()
  await d.page.mouse.move(b.x + 400, b.y + 300); await d.page.mouse.down(); await d.page.mouse.move(b.x + 460, b.y + 330, { steps: 4 }); await d.page.mouse.up()
  const last = (await d.sent('window')).at(-1)
  assert.ok(last.x > 100 && last.y > 60, JSON.stringify(last))
  assert.equal(await layer.isVisible(), false)
  assert.deepEqual(await d.sent('press'), [], 'none of it reached the machine as a click')
  await d.close()
})

test('an agent from before, or a machine without a window manager: no buttons, and raise as always', { timeout: 60_000 }, async () => {
  const d = await phone({})
  assert.equal(await d.id('winbar').isVisible(), false)
  await d.page.locator('.task:has(.ticon)').first().tap()
  assert.equal((await d.sent('raise')).length, 1)
  assert.deepEqual(await d.sent('window'), [])
  await d.close()
})

test('a question that must be answered shows up even while looking at another window', { timeout: 60_000 }, async () => {
  const d = await phone(scene([win()], [NOTE]))
  await d.page.locator('.task:has(.ticon)').tap()
  await patch(d, 1, { put: [{ id: 5, p: 0, r: 'dialog', n: 'Guardar', x: 300, y: 200, w: 400, h: 200, s: 'd' }], order: [1, 5], wins: [win({ active: false }), { id: 5, app: 'editor', name: '¿Guardar?', active: true, modal: true, can: ['close'] }] })
  assert.match(await d.id('win-title').innerText(), /¿Guardar\?/)
  await d.close()
})

test('the buttons an app draws for itself are not repeated; a lone «Close» stays', { timeout: 60_000 }, async () => {
  const b = (id, n, x, p = 1) => ({ id, p, r: 'button', n, x, y: 62, w: 32, h: 32, s: 'd' })
  const nodes = [NOTE, b(2, 'Minimize', 800), b(3, 'Maximize', 832), b(4, 'Close', 864), { id: 6, p: 1, r: 'page tab', n: 'Hoja', x: 110, y: 62, w: 200, h: 32, s: 'd' }, b(7, 'Close', 280, 6)]
  const hidden = async (s) => { const d = await phone(s); const got = await d.page.locator('.n.twin').evaluateAll((l) => l.map((g) => Number(g.dataset.id))); await d.close(); return got }
  assert.deepEqual(await hidden(scene([win()], nodes)), [2, 3, 4])
  assert.deepEqual(await hidden({ ...scene([win({ can: undefined })], nodes), feat: undefined }), [], 'without ours, the app’s stay')
})

test('the title of a window is not written over what the app puts there', { timeout: 60_000 }, async () => {
  const shown = async (y) => { const d = await phone(scene([win()], [NOTE, { id: 2, p: 1, r: 'menu', n: 'Archivo', x: 104, y, w: 60, h: 20, s: 'd' }])); const v = await d.page.locator('.n[data-id="1"] text').isVisible(); await d.close(); return v }
  assert.deepEqual([await shown(62), await shown(90)], [false, true])
})

test('text with its own size, family, colour and lines; a colour that cannot be read is corrected', { timeout: 60_000 }, async () => {
  const d = await phone(scene([win()], [
    { ...NOTE, f: { z: 14, k: 'm', c: 'cccccc', g: '121314' } },
    { id: 2, p: 1, r: 'text', t: 'const a = 1\n\n  return a', x: 120, y: 100, w: 600, h: 300, s: 'dem', l: { x: 4, y: 10, d: 20 } },
    { id: 3, p: 1, r: 'heading', t: 'Título', x: 120, y: 420, w: 300, h: 40, s: 'd', f: { z: 28, b: 1, c: '222222', g: '121314' } },
    { id: 4, p: 1, r: 'push button', n: 'Aceptar', x: 500, y: 420, w: 120, h: 30, s: 'd' }
  ]))
  const look = await d.page.evaluate(() => [2, 3, 4].map((id) => {
    const t = document.querySelector(`.n[data-id="${id}"] text`)
    const c = getComputedStyle(t)
    return { size: c.fontSize, family: c.fontFamily, weight: c.fontWeight, fill: c.fill, rows: [...t.querySelectorAll('tspan')].map((s) => [s.textContent, Number(s.getAttribute('y'))]) }
  }))
  assert.deepEqual([look[0].size, look[0].family, look[0].fill], ['14px', 'monospace', 'rgb(204, 204, 204)'])
  assert.deepEqual(look[0].rows.map(([s, y]) => [s, Math.round(y)]), [['const a = 1', 115], ['  return a', 155]])
  assert.deepEqual([look[1].size, look[1].weight], ['28px', '700'])
  assert.ok(Number(/\d+/.exec(look[1].fill)[0]) > 0x80, `too dark on black: ${look[1].fill}`)
  assert.notEqual(look[2].family, 'monospace', 'a button does not take the letter of the document')
  await d.close()
})

test('several areas without text: it says how many, and each can be seen', { timeout: 60_000 }, async () => {
  const zone = (id, x, hole) => ({ id, p: 1, r: 'panel', x, y: 100, w: 200 + id, h: 200, s: 'd', hole })
  const d = await phone(scene([win()], [NOTE, zone(2, 120, 2), zone(3, 340, 2), zone(4, 600, 1)]))
  assert.match(await d.id('zones').innerText(), /tiene 3 zonas/)
  for (let i = 0; i < 2; i++) await d.id('zones-next').tap()
  assert.deepEqual((await d.sent('video')).map((m) => m.id), [4, 3, 2], 'the real picture first, then by size')
  await d.close()
})
