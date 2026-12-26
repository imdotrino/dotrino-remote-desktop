// La página de verdad en un Chromium sin ventana, con la red doblada (fake-agent.js): la compila una
// vez, la sirve con `route` y no deja salir nada más.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { chromium } from 'playwright'

const ORIGIN = 'https://remote-desktop.dotrino.com'
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const FAKE = join(ROOT, 'test/fixtures/fake-agent.js')
const FAKED = new Set(['./vault.js', '@dotrino/remote-agent/client', '@dotrino/remote-agent/discover', '@dotrino/proxy-client'])
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }
export const { version: PAGE } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))

/**
 * Compila la página y abre el navegador. `transform`: un cambio al código, como el de un plugin de Vite.
 * @param {(code: string, id: string) => string | null} [transform]
 */
export async function startPages (transform = () => null) {
  const dist = await mkdtemp(join(tmpdir(), 'remote-desktop-e2e-'))
  await build({
    root: ROOT,
    logLevel: 'error',
    // Sin vite.config.js: su `spa-routes` escribe en dist/ del repo.
    configFile: false,
    base: '/',
    define: { __APP_VERSION__: JSON.stringify(PAGE) },
    build: { outDir: dist, emptyOutDir: true },
    plugins: [{ name: 'fake-agent', enforce: 'pre', resolveId: (id, from) => FAKED.has(id) && from?.endsWith('/src/main.js') ? FAKE : null, transform }]
  })
  const browser = await chromium.launch({ headless: true })

  /** Abre el escritorio de «Casa». `v`: lo que declara el agente; `scene`: lo que cambia de su escena. */
  async function openDesktop ({ v = null, scene = {}, locale = 'es-EC', viewport = { width: 420, height: 800 }, touch = false }) {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale, hasTouch: touch, isMobile: touch })
    await ctx.route('**/*', (route) => route.abort())
    await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    await ctx.route(`${ORIGIN}/**`, async (route) => {
      let path = new URL(route.request().url()).pathname
      if (!extname(path)) path = '/index.html'
      try {
        return await route.fulfill({ status: 200, contentType: TYPES[extname(path)] || 'application/octet-stream', body: await readFile(join(dist, path)) })
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
        return route.fulfill({ status: 404, body: 'not found' })
      }
    })
    await ctx.addInitScript((d) => { window.__agentV = d.v; window.__scene = d.scene; window.__sent = [] }, { v, scene })
    const page = await ctx.newPage()
    const problems = []
    page.on('pageerror', (e) => problems.push(e.message))
    await page.goto(ORIGIN + '/desktops')
    await page.getByTestId('machine-item').waitFor({ timeout: 5_000 })
    const listVersion = await page.getByTestId('versions').innerText()
    await page.getByTestId('machine-item').click()
    await page.getByTestId('versions').filter({ hasText: '·' }).waitFor({ timeout: 5_000 })
    return {
      page,
      listVersion,
      id: (testid) => page.getByTestId(testid),
      /** Lo que la página le mandó al agente, de ese tipo. */
      sent: (type) => page.evaluate((k) => window.__sent.filter((m) => m.type === k), type),
      push: (msg) => page.evaluate((m) => window.__push(m), msg),
      async close () { assert.deepEqual(problems, []); await ctx.close() }
    }
  }
  return { openDesktop, stop: async () => { await browser.close(); await rm(dist, { recursive: true, force: true }) } }
}
