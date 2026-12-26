// El texto que se ve (text.js) y la ventana en limpio (tree.js), sin escritorio.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clean, contrast, fontOf, placesOf, readText } from '../text.js'
import { shareFont, tidy } from '../tree.js'

/** Un texto de letra fija de 8×16 en renglones de `d` px, con `skip` renglones ya desplazados. */
function source (text, { x = 10, y = 20, skip = 0, d = 20, wrap = Infinity, attributes = {} } = {}) {
  const chars = [...text]
  const spots = []
  let row = 0; let col = 0; const starts = [0]
  chars.forEach((ch, i) => {
    if (col >= wrap) { row++; col = 0; starts.push(i) }
    spots.push({ x: x + col * 8, y: y + (row - skip) * d, w: 8, h: 16 })
    if (ch === '\n') { row++; col = 0; starts.push(i + 1) } else col++
  })
  const asked = { text: 0 }
  return {
    asked,
    count: async () => chars.length,
    text: async (a, b) => { asked.text += b - a; return chars.slice(a, b).join('') },
    extents: async (i) => spots[Math.min(i, chars.length - 1)],
    line: async (i) => { const from = starts.findLast((s) => s <= i); return { from, to: starts.find((s) => s > i) ?? chars.length } },
    attributes: async (i) => (typeof attributes === 'function' ? attributes(i) : { at: attributes, size: chars.length })
  }
}
const box = { x: 10, y: 20, w: 600, h: 200 }

test('un texto de un renglón va entero, con su letra y sin sitios', async () => {
  const at = { size: '18pt', weight: '700', 'family-name': 'Noto Sans', 'fg-color': '0,101,140', 'bg-color': '251,250,246' }
  assert.deepEqual(await readText(source('Vivero', { attributes: at }), { ...box, h: 28 }, box), { text: 'Vivero', font: { z: 24, b: 1, c: '00658c', g: 'fbfaf6' } })
})

test('de un documento largo sale lo que se VE, no el comienzo', async () => {
  const doc = Array.from({ length: 900 }, (_, i) => `renglón ${i}`).join('\n')
  const src = source(doc, { skip: 500 })
  const got = await readText(src, box, box)
  assert.deepEqual(got.text.split('\n'), Array.from({ length: 10 }, (_, i) => `renglón ${500 + i}`))
  assert.deepEqual(got.lines, { x: 0, y: 8, d: 20 })
  assert.ok(src.asked.text < 3000, `no se lee el documento entero (${src.asked.text})`)
})

test('lo que tapa el recorte no sale', async () => {
  const got = await readText(source('uno\ndos\ntres\ncuatro'), box, { x: 10, y: 45, w: 600, h: 30 })
  assert.equal(got.text, 'dos\ntres')
})

test('un párrafo que la app partió a lo ancho sale partido igual', async () => {
  const got = await readText(source('aaaa bbbb cccc dddd eeee', { wrap: 10 }), { ...box, w: 80, h: 80 }, box)
  assert.deepEqual(got.text.split('\n'), ['aaaa bbbb', 'cccc dddd', 'eeee'])
})

test('una app que no dice dónde va cada letra: su texto, seguido', async () => {
  const src = { ...source('uno\ndos\ntres'), extents: async () => ({ x: 0, y: 0, w: 0, h: 0 }) }
  assert.deepEqual(await readText(src, box, box), { text: 'uno\ndos\ntres' })
})

test('la letra es la del trozo más largo, no la del comentario de arriba', async () => {
  const code = '// nota\n' + 'const total = 1\n'.repeat(6)
  const src = source(code, { attributes: (i) => (i < 7 ? { at: { 'fg-color': '0,128,0', 'bg-color': '255,255,255' }, size: 7 } : { at: { 'fg-color': '0,0,0', 'bg-color': '255,255,255' }, size: 90 }) })
  assert.equal((await readText(src, box, box)).font.c, '000000')
})

test('fontOf: tamaños de GTK y de la web, familias, y un fondo que es mentira', () => {
  assert.deepEqual(fontOf({ size: '10', 'family-name': 'DejaVu Sans Mono', weight: '400', 'fg-color': '11822,13364,13878', 'bg-color': '65535,65535,65535' }), { z: 13, k: 'm', c: '2e3436', g: 'ffffff' })
  assert.deepEqual(fontOf({ size: '12pt', 'family-name': 'Liberation Serif' }), { z: 16, k: 's' })
  assert.deepEqual(fontOf({ 'fg-color': '11822,13364,13878', 'bg-color': '0,0,0' }), undefined, 'gris oscuro sobre negro: el fondo no es ese')
  assert.equal(fontOf({}), undefined)
  assert.equal(Math.round(contrast('000000', 'ffffff')), 21)
})

test('clean: ni caracteres de iconos ni marcas de hijo', () => {
  assert.equal(clean('\uEA60 a\uFFFCb'), ' a b')
})

test('placesOf: tres números si van parejos, dos por renglón si no', () => {
  const row = (s, y, x = 10) => ({ s, x, y, w: 8, h: 16 })
  assert.deepEqual(placesOf([row('a', 20), row('', 0), row('b', 60)], box), { x: 0, y: 8, d: 20 })
  assert.deepEqual(placesOf([row('a', 20), row('b', 45), row('c', 60)], box), [0, 8, 0, 33, 0, 48])
})

const node = (id, p, r, o = {}) => ({ id, p, r, x: 0, y: 0, w: 800, h: 600, s: 'd', ...o })
const small = { w: 100, h: 20 }

test('tidy: sin contenedores mudos, y lo suyo cuelga del que queda', () => {
  const got = tidy([node(1, 0, 'frame', { n: 'Nota' }), node(2, 1, 'panel'), node(3, 2, 'filler', { n: 'caja' }), node(4, 3, 'push button', { n: 'Aceptar', ...small }), node(5, 1, 'label', small)])
  assert.deepEqual(got.map((n) => [n.id, n.p]), [[1, 0], [4, 1]])
})

test('tidy: el texto que ya dicen los hijos no se repite en el padre', () => {
  const got = tidy([node(1, 0, 'frame', { n: 'Web' }), node(2, 1, 'paragraph', { t: 'Hola mundo', ...small }), node(3, 2, 'static', { t: 'Hola', ...small }), node(4, 2, 'static', { t: ' mundo', ...small }),
    node(5, 1, 'push button', { n: 'Cerrar', ...small }), node(6, 5, 'label', { t: 'Cerrar', ...small }), node(7, 1, 'paragraph', { t: 'Otra cosa', ...small }), node(8, 7, 'link', { n: 'aquí', ...small })])
  assert.deepEqual(got.map((n) => [n.id, n.t ?? n.n]), [[1, 'Web'], [3, 'Hola'], [4, ' mundo'], [5, undefined], [6, 'Cerrar'], [7, 'Otra cosa'], [8, 'aquí']])
})

test('tidy: una zona grande sin nada publicado es un hueco, recortado a la ventana', () => {
  const got = tidy([node(1, 0, 'frame', { n: 'Archivos' }), node(2, 1, 'push button', { n: 'Atrás', ...small }), node(3, 1, 'panel', { x: 200, y: 100, w: 900, h: 400 }), node(4, 1, 'panel', { x: 210, y: 110, w: 300, h: 200 }), node(5, 1, 'panel', { x: 0, y: 500, w: 800, h: 40 })])
  assert.deepEqual(got.filter((n) => n.hole).map((n) => [n.id, n.hole, n.x, n.y, n.w, n.h]), [[3, 2, 200, 100, 600, 400]], 'ni el de dentro ni un margen fino')
})

test('tidy: una zona con texto encima no es un hueco, y en una web tampoco se buscan', () => {
  const label = node(4, 1, 'label', { n: 'Hola', x: 300, y: 300, ...small })
  assert.equal(tidy([node(1, 0, 'frame', { n: 'A' }), node(3, 1, 'panel'), label]).some((n) => n.hole), false)
  assert.equal(tidy([node(1, 0, 'frame', { n: 'A' }), node(2, 1, 'document web'), node(3, 2, 'section', { x: 100, y: 100, w: 500, h: 400 }), node(5, 2, 'push button', { n: 'x', ...small })]).some((n) => n.hole), false)
})

test('tidy: una ventana muda por dentro es un hueco entero', () => {
  assert.deepEqual(tidy([node(1, 0, 'frame', { n: 'Juego' }), node(2, 1, 'filler', small)]).map((n) => [n.id, n.hole]), [[1, 1]])
})

test('shareFont: la que más se repite va en la ventana, y se conserva aunque deje de serlo', () => {
  const nodes = () => [node(1, 0, 'frame'), node(2, 1, 'label', { f: { z: 13 } }), node(3, 1, 'label', { f: { z: 20 } }), node(4, 1, 'label', { f: { z: 13 } })]
  const one = nodes()
  assert.deepEqual(shareFont(one, undefined), { z: 13 })
  assert.deepEqual(one.map((n) => n.f), [{ z: 13 }, undefined, { z: 20 }, undefined])
  const two = nodes()
  assert.deepEqual(shareFont(two, { z: 20 }), { z: 20 })
  assert.deepEqual(two.map((n) => n.f), [{ z: 20 }, { z: 13 }, undefined, { z: 13 }])
})
