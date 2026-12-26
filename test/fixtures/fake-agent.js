// Dobles para test/e2e/ (los pone page.js): sustituyen a src/vault.js, al descubrimiento y al cliente de
// @dotrino/remote-agent, y a @dotrino/proxy-client. El agente contesta una escena inventada con la
// declaración que la prueba deja en `window.__agentV` y lo que cambie en `window.__scene`, apunta en
// `window.__sent` lo que recibe y manda lo que se le pida con `window.__push`.
import { demoScene } from '../../src/demo.js'

export const identity = async () => { throw new Error('no identity in this test') }
export const getLink = async () => ({ paired: true, id: {}, cert: {}, iss: 'iss' })

// Inventada: solo tiene la forma de una llave pública.
const SUB = JSON.stringify({ crv: 'P-256', kty: 'EC', x: 'fake', y: 'fake' })
export const listAgentsByLabel = async () => [{ sub: SUB, label: 'Casa', cn: null }]
export const probeAgents = async () => new Map([[SUB,{ kind: 'remote-desktop-agent' }]])

export class WebSocketProxyClient {
  async connect () {}
  close () {}
}

export class RemoteAgentClient {
  constructor () {
    this.handlers = { message: [], error: [], resumed: [] }
    window.__push = (msg) => { for (const cb of this.handlers.message) cb(msg) }
  }

  on (ev, cb) { this.handlers[ev].push(cb) }
  async connect () {}
  async close () { window.__closed = (window.__closed || 0) + 1 }
  async send (msg) {
    window.__sent.push(msg)
    if (msg.type !== 'scene') return
    const v = window.__agentV
    const scene = { type: 'scene', ...(v ? { v } : {}), ...demoScene(), ...window.__scene }
    setTimeout(() => window.__push(scene), 0)
  }
}
