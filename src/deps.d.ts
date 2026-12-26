// La versión de esta build: la escribe vite.config.js (`define`).
declare const __APP_VERSION__: string

// @dotrino/compat no publica tipos: aquí, lo que usa la página. Cuando los traiga, esto se borra.
declare module '@dotrino/compat' {
  export interface Declaration { product: string, version: string, protocol: number, speaks: number[] }
  export interface BrokenEntry { product: string, versions: string | string[], why?: string, fix?: string }
  export interface Verdict { compatible: boolean, code: string, reason: string, peer: Declaration | null }
  export const BROKEN_PEER: string
  export const INCOMPATIBLE_PROTOCOL: string
  export const UNDECLARED: string
  export function declare (d: { product: string, version: string, protocol: number, speaks?: number[] }): Declaration
  export function check (o: { mine: Declaration, theirs: unknown, broken?: BrokenEntry[] }): Verdict
}
