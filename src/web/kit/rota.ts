import { useSyncExternalStore } from 'react'

const ler = () => location.hash.slice(1) || '/'
const ouvir = (f: () => void) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }
/** Rota por hash: "#/pedidos/12?aba=itens" vira { partes: ['pedidos','12'], busca }. */
export function useRota() {
  const h = useSyncExternalStore(ouvir, ler)
  const [caminho = '/', q = ''] = h.split('?')
  return { caminho, partes: caminho.split('/').filter(Boolean).map(decodeURIComponent), busca: new URLSearchParams(q) }
}
export const ir = (caminho: string) => { location.hash = caminho }
