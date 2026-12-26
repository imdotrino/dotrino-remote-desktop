// Qué ventana X11 es una de accesibilidad, cuando basta con la que más se parece (raise.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickWindow, sameTitle, windowsOf } from '../raise.js'

test('windowsOf: las del proceso con su título y su sitio; sin xdotool, con el code pedido', async () => {
  const exec = async (cmd, args) => (args[0] === 'search' ? '11\n22\n' : `Nota ${args[1]}\nWINDOW=${args[1]}\nX=1\nY=2\nWIDTH=30\nHEIGHT=40\n`)
  assert.deepEqual(await windowsOf(5, exec, 'no-icon'), [11, 22].map((id) => ({ id: String(id), name: `Nota ${id}`, x: 1, y: 2, w: 30, h: 40 })))
  const missing = async () => { throw Object.assign(new Error('spawn xdotool ENOENT'), { code: 'ENOENT' }) }
  await assert.rejects(() => windowsOf(5, missing, 'no-icon'), { code: 'no-icon' })
})

test('pickWindow: Chrome con el perfil añadido en accesibilidad, por sitio y por parecido', () => {
  const cands = [
    { id: '1', name: 'google-chrome-stable', x: 0, y: 0, w: 10, h: 10 },
    { id: '2', name: 'Inbox - Zoho Mail (dev@x.ec) - Google Chrome', x: 100, y: 50, w: 800, h: 600 },
    { id: '3', name: 'Gmail - Google Chrome', x: 900, y: 50, w: 800, h: 600 }
  ]
  const a11y = 'Inbox - Zoho Mail (dev@x.ec) - High memory usage - 1.2 GB - Google Chrome - Developer'
  assert.equal(pickWindow(cands, a11y, { x: 110, y: 60, w: 790, h: 590 }), '2')
  assert.equal(pickWindow(cands, a11y, null), '2')
  assert.equal(pickWindow(cands, 'Nada que ver', null), null)
})

test('pickWindow: varias ventanas de Chrome maximizadas (mismo sitio) se distinguen por el título', () => {
  const r = { x: 1920, y: 0, w: 1920, h: 1039 }
  const cands = [
    { id: 'a', name: 'Login Page - Google Chrome', ...r },
    { id: 'b', name: 'Inbox - Zoho Mail - Google Chrome', ...r },
    { id: 'c', name: '@dotrino/remote-desktop-agent - npm - Google Chrome', ...r }
  ]
  assert.equal(pickWindow(cands, 'Inbox - Zoho Mail - Google Chrome - Santiago', r), 'b')
  assert.equal(pickWindow(cands, '@dotrino/remote-desktop-agent - npm - Google Chrome - Santiago', r), 'c')
  assert.equal(pickWindow(cands, 'Otra cosa', r), null, 'con varias en el mismo sitio, el sitio no decide')
  assert.equal(sameTitle('Login Page - Google Chrome', 'Login Page - Google Chrome - Santiago'), true)
  assert.equal(sameTitle('', 'x'), false)
})
