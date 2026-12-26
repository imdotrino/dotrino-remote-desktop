/**
 * roles.js — cómo se dibuja cada rol de accesibilidad. Lo usan las dos puntas: el cliente para
 * pintar (src/render.js) y el agente para no mandar lo que nadie va a pintar (tree.js). Funciones
 * puras, sin dependencias.
 */

/** @typedef {import('./atspi.js').Node} Node */
/** @typedef {'hole' | 'win' | 'field' | 'check' | 'btn' | 'band' | 'cell' | 'heading' | 'silent' | 'text'} Kind */

/** Roles que se dibujan como caja pulsable. */
const BUTTONS = new Set(['push button', 'button', 'toggle button', 'menu item', 'check menu item',
  'radio menu item', 'page tab', 'combo box', 'link', 'spin button', 'tool bar item'])
/** Roles que se dibujan como campo donde se escribe. */
const FIELDS = new Set(['entry', 'text', 'password text', 'terminal', 'document text', 'spin button'])
/** Bandas de fondo. */
const BANDS = new Set(['menu bar', 'tool bar', 'status bar', 'statusbar', 'page tab list', 'header', 'title bar'])
/** Ventanas. */
const WINDOWS = new Set(['frame', 'window', 'dialog', 'alert', 'file chooser', 'menu', 'popup menu', 'tool tip'])
/** Contenedores que no se pintan: su contenido ya se pinta. */
const SILENT = new Set(['panel', 'filler', 'section', 'scroll pane', 'viewport', 'layered pane',
  'split pane', 'grouping', 'form', 'table', 'tree table', 'list', 'tree', 'document web',
  'document frame', 'redundant object', 'unknown', 'application', 'internal frame', 'desktop frame',
  'directory pane', 'landmark'])

/** ¿Es un contenedor que no se pinta? @param {string} role @returns {boolean} */
export const isSilent = (role) => SILENT.has(role)
/** ¿Es una ventana (o un menú)? @param {string} role @returns {boolean} */
export const isWindowRole = (role) => WINDOWS.has(role)

/** El texto que enseña un nodo: el de dentro si lo tiene, si no su nombre. @param {Pick<Node, 'n' | 't'>} n @returns {string} */
export function labelOf (n) {
  return String((n.t ?? n.n) || '').replace(/\s+/g, ' ').trim()
}

/** La clase de un nodo: lo que decide su aspecto. @param {Pick<Node, 'r' | 's' | 'hole'>} n @returns {Kind} */
export function kindOf (n) {
  if (n.hole) return 'hole'
  if (WINDOWS.has(n.r)) return 'win'
  if (FIELDS.has(n.r) && (n.s || '').includes('e')) return 'field'
  if (n.r === 'check box' || n.r === 'radio button') return 'check'
  if (BUTTONS.has(n.r)) return 'btn'
  if (BANDS.has(n.r)) return 'band'
  if (n.r === 'table cell' || n.r === 'list item' || n.r === 'tree item' || n.r === 'table row') return 'cell'
  if (n.r === 'heading') return 'heading'
  if (SILENT.has(n.r)) return 'silent'
  return 'text'
}

/** ¿Sale algo en pantalla de este nodo? Una caja sin nada escrito también se ve. @param {Node} n @returns {boolean} */
export function isDrawn (n) {
  const kind = kindOf(n)
  if (kind === 'silent') return false
  if (kind === 'text' || kind === 'heading') return !!labelOf(n)
  // De una celda solo se ve su texto, y su fondo si está elegida o con el foco.
  if (kind === 'cell') return !!labelOf(n) || /[sf]/.test(n.s || '')
  return true
}
