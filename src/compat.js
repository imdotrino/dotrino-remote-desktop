/**
 * compat.js — qué versión es esta página y si se entiende con el agente de la máquina (§14).
 * Informa y no bloquea, salvo que hablen protocolos distintos: ahí no hay escena que pintar.
 */
import { declare, check, BROKEN_PEER, INCOMPATIBLE_PROTOCOL, UNDECLARED } from '@dotrino/compat'

/** Lo que es esta página. `protocol` sube solo cuando cambia el cable (agent/index.js). */
export const MINE = declare({ product: 'remote-desktop', version: __APP_VERSION__, protocol: 1, speaks: [1] })

/**
 * Versiones del agente con un fallo conocido, por versión exacta. Hoy ninguna.
 * @type {import('@dotrino/compat').BrokenEntry[]}
 */
export const BROKEN_AGENTS = []

/**
 * @typedef {object} AgentJudgement
 * @property {string | null} version  la del agente, o `null` si no la dice
 * @property {'' | 'warn_undeclared' | 'warn_broken' | 'warn_old_agent' | 'warn_old_page'} warning
 *   la clave del aviso; vacía si todo cuadra
 * @property {boolean} understood  `false` solo si habla un protocolo que esta página no conoce
 */

/**
 * Juzga al agente por la declaración que manda con la escena (`v`).
 * @param {unknown} theirs  un agente que no la manda (de antes) llega como `undefined`
 * @param {import('@dotrino/compat').BrokenEntry[]} [broken]
 * @returns {AgentJudgement}
 */
export function judgeAgent (theirs, broken = BROKEN_AGENTS) {
  const { compatible, code, peer } = check({ mine: MINE, theirs, broken })
  const version = peer?.version ?? null
  // Una versión rota puede hablar además otro protocolo: `check` solo dice lo primero que ve.
  const understood = !peer || MINE.speaks.includes(peer.protocol)
  if (compatible) return { version, warning: '', understood }
  if (code === UNDECLARED) return { version, warning: 'warn_undeclared', understood }
  if (code === BROKEN_PEER && understood) return { version, warning: 'warn_broken', understood }
  if (peer && (code === INCOMPATIBLE_PROTOCOL || !understood)) {
    return { version, warning: peer.protocol > MINE.protocol ? 'warn_old_page' : 'warn_old_agent', understood }
  }
  throw new Error(`unknown compat verdict: ${code}`)
}
