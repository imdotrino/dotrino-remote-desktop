// La versión que declara la página y el juicio sobre la del agente (§14).
import { test } from 'node:test'
import assert from 'node:assert/strict'

globalThis.__APP_VERSION__ = '0.18.1'
const { MINE, judgeAgent } = await import('../src/compat.js')

const agent = (o = {}) => ({ product: 'remote-desktop-agent', version: '0.12.0', protocol: 1, speaks: [1], ...o })
const broken = [{ product: 'remote-desktop-agent', versions: '0.12.0' }]

test('the page declares itself', () => {
  assert.deepEqual(MINE, { product: 'remote-desktop', version: '0.18.1', protocol: 1, speaks: [1] })
})

test('up to date: no warning', () => {
  assert.deepEqual(judgeAgent(agent()), { version: '0.12.0', warning: '', understood: true })
})

test('an agent that does not say its version is flagged, and still understood', () => {
  for (const v of [undefined, null, 'x', { version: '0.12.0' }]) {
    assert.deepEqual(judgeAgent(v), { version: null, warning: 'warn_undeclared', understood: true })
  }
})

test('a broken version is flagged, and only that exact one', () => {
  assert.deepEqual(judgeAgent(agent(), broken), { version: '0.12.0', warning: 'warn_broken', understood: true })
  assert.equal(judgeAgent(agent({ version: '0.12.1' }), broken).warning, '')
})

test('another protocol is not understood, and says which side is older', () => {
  assert.deepEqual(judgeAgent(agent({ protocol: 2, speaks: [2] })), { version: '0.12.0', warning: 'warn_old_page', understood: false })
  assert.deepEqual(judgeAgent(agent({ protocol: 0, speaks: [0] })), { version: '0.12.0', warning: 'warn_old_agent', understood: false })
})

test('a broken version that also speaks another protocol is not understood', () => {
  assert.deepEqual(judgeAgent(agent({ protocol: 2, speaks: [2] }), broken), { version: '0.12.0', warning: 'warn_old_page', understood: false })
})
