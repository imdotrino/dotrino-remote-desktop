// El aviso de versión (§14) en un navegador de verdad, en español y en inglés: al día no se ve nada;
// sin versión o con una rota se avisa y el escritorio sigue; con otro protocolo no se pinta.
// El agente es un doble (test/fixtures/fake-agent.js) y nada sale a la red.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { PAGE, startPages } from '../fixtures/page.js'

const BROKEN = '0.0.9'
const agent = (o = {}) => ({ product: 'remote-desktop-agent', version: '0.12.0', protocol: 1, speaks: [1], ...o })

let pages
before(async () => {
  let marked = false
  pages = await startPages((code, id) => {
    // La lista de rotas está vacía hoy: aquí se marca una versión que no existe.
    if (!id.endsWith('/src/compat.js')) return null
    const out = code.replace('BROKEN_AGENTS = []', `BROKEN_AGENTS = [{ product: 'remote-desktop-agent', versions: '${BROKEN}' }]`)
    marked = out !== code
    return out
  })
  assert.ok(marked, 'the broken version was not injected')
}, { timeout: 180_000 })
after(() => pages?.stop())

/** Abre el escritorio de «Casa» con un agente que declara `v`. */
async function openDesktop (v, locale) {
  const d = await pages.openDesktop({ v, locale })
  return { ...d, versions: await d.id('versions').innerText(), warning: d.id('version-warning'), painted: await d.page.locator('[data-testid=screen] .n').count() }
}

const LANGS = [
  ['es-EC', { page: 'Página', agent: 'Agente', none: 'Agente sin versión', undeclared: /Casa no dice qué versión es\. Actualízalo/, broken: /La versión 0\.0\.9 .*Casa tiene un fallo conocido/, oldAgent: /ya no se entienden\. Actualiza el programa/, oldPage: /ya no se entienden\. Recarga la página/ }],
  ['en-US', { page: 'Page', agent: 'Agent', none: 'Agent without a version', undeclared: /Casa does not say which version it is\. Update it/, broken: /Version 0\.0\.9 .*Casa has a known fault/, oldAgent: /no longer understand each other\. Update the program/, oldPage: /no longer understand each other\. Reload the page/ }]
]

for (const [locale, T] of LANGS) {
  test(`up to date: both versions, no warning (${locale})`, { timeout: 60_000 }, async () => {
    const d = await openDesktop(agent(), locale)
    assert.equal(d.listVersion, `${T.page} ${PAGE}`)
    assert.equal(d.versions, `${T.page} ${PAGE} · ${T.agent} 0.12.0`)
    assert.equal(await d.warning.isVisible(), false)
    assert.ok(d.painted > 0)
    await d.close()
  })

  test(`agent without version: warns and keeps working (${locale})`, { timeout: 60_000 }, async () => {
    const d = await openDesktop(null, locale)
    assert.equal(d.versions, `${T.page} ${PAGE} · ${T.none}`)
    assert.match(await d.warning.innerText(), T.undeclared)
    assert.ok(d.painted > 0)
    await d.close()
  })

  test(`broken version: warns and keeps working (${locale})`, { timeout: 60_000 }, async () => {
    const d = await openDesktop(agent({ version: BROKEN }), locale)
    assert.match(await d.warning.innerText(), T.broken)
    assert.ok(d.painted > 0)
    await d.close()
  })

  for (const [protocol, text] of [[0, T.oldAgent], [2, T.oldPage]]) {
    test(`protocol ${protocol}: says so, paints and sends nothing (${locale})`, { timeout: 60_000 }, async () => {
      const d = await openDesktop(agent({ protocol, speaks: [protocol] }), locale)
      assert.match(await d.warning.innerText(), text)
      assert.equal(d.painted, 0)
      await d.page.getByTestId('keyboard').click()
      await d.page.getByTestId('key-esc').click()
      assert.deepEqual(await d.page.evaluate(() => window.__sent.map((m) => m.type)), ['scene'])
      assert.equal(await d.page.evaluate(() => window.__closed), 1)
      await d.page.getByTestId('disconnect').click()
      await d.page.getByTestId('machine-item').waitFor()
      await d.close()
    })
  }
}
