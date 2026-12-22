import { useCallback, useEffect, useRef, useState } from 'react'

type Transporte = (url: string, init?: RequestInit) => Promise<Response>
let transporte: Transporte = (url, init) => fetch(url, init)
export const usarTransporte = (t: Transporte) => { transporte = t }

export async function api<T>(url: string, metodo = 'GET', corpo?: unknown): Promise<T> {
  const r = await transporte(url, {
    method: metodo,
    ...(corpo === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) }),
  })
  const dados = r.status === 204 ? null : await r.json().catch(() => null)
  if (!r.ok) throw new Error((dados as { erro?: string } | null)?.erro ?? `Erro ${r.status}`)
  return dados as T
}

/** Busca com recarga. Resposta atrasada de uma url antiga é descartada. */
export function useDados<T>(url: string) {
  const [estado, setEstado] = useState<{ url: string; dados?: T; erro?: string }>({ url })
  const vez = useRef(0)
  const recarregar = useCallback(async () => {
    const minha = ++vez.current
    try {
      const dados = await api<T>(url)
      if (minha === vez.current) setEstado({ url, dados })
    } catch (e) {
      if (minha === vez.current) setEstado({ url, erro: (e as Error).message })
    }
  }, [url])
  useEffect(() => { void recarregar(); return () => { vez.current++ } }, [recarregar])
  return { dados: estado.dados, erro: estado.erro, carregando: estado.url !== url || (!estado.dados && !estado.erro), recarregar }
}
