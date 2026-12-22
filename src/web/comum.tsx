import { useEffect } from 'react'
import type { Causa, Modo, Resultado } from '../core/decisao.ts'
import type { ResumoCanal, ResumoCiclo } from '../server/repo.ts'
import { api, useDados } from './kit/api.ts'
import { numero } from './kit/formato.ts'
import { ir } from './kit/rota.ts'
import { avisar, Selo, tentar, type Tom } from './kit/ui.tsx'

/** Avisa as telas abertas que algo foi gravado. */
export const mudou = () => dispatchEvent(new Event('dados'))
export function useVivo<T>(url: string) {
  const d = useDados<T>(url)
  const { recarregar } = d
  useEffect(() => {
    const ler = () => { void recarregar() }
    addEventListener('dados', ler)
    const t = setInterval(() => { if (!document.hidden) ler() }, 20_000)
    return () => { removeEventListener('dados', ler); clearInterval(t) }
  }, [recarregar])
  return d
}
export const gravar = (url: string, metodo: string, corpo?: unknown, ok?: string) =>
  tentar(async () => { await api(url, metodo, corpo); mudou() }, ok)

export const CAUSA: Record<Causa, { nome: string; tom: Tom }> = {
  queda_brusca: { nome: 'Queda brusca', tom: 'aviso' }, muitos_zeros: { nome: 'Muitos zeros', tom: 'aviso' },
  fonte_velha: { nome: 'Leitura velha', tom: 'aviso' }, fonte_futura: { nome: 'Relógio da fonte', tom: 'aviso' },
  sem_leitura: { nome: 'Sem leitura', tom: 'neutro' }, canal_pausado: { nome: 'Canal pausado', tom: 'neutro' }, canal_desligado: { nome: 'Desligado', tom: 'neutro' },
  simulacao: { nome: 'Simulação', tom: 'neutro' }, falha_envio: { nome: 'Falha no envio', tom: 'ruim' }, adiado: { nome: 'Adiado', tom: 'neutro' },
  mudou_no_canal: { nome: 'Mudou no canal', tom: 'destaque' }, aguardando: { nome: 'Próximo ciclo', tom: 'neutro' },
}
export const SeloCausa = (p: { causa: Causa }) => <Selo tom={CAUSA[p.causa].tom}>{CAUSA[p.causa].nome}</Selo>

export const RESULTADOS: { id: Resultado; um: string; muitos: string }[] = [
  { id: 'publicado', um: 'publicado', muitos: 'publicados' }, { id: 'simulado', um: 'simulado', muitos: 'simulados' },
  { id: 'igual', um: 'igual', muitos: 'iguais' }, { id: 'segurado', um: 'segurado', muitos: 'segurados' },
  { id: 'adiado', um: 'adiado', muitos: 'adiados' }, { id: 'falhou', um: 'falhou', muitos: 'falharam' },
]
export const contar = (r: Resultado, n: number) => { const x = RESULTADOS.find((y) => y.id === r)!; return `${numero(n)} ${n === 1 ? x.um : x.muitos}` }
export const SeloResultado = (p: { r: Resultado }) => (
  <Selo tom={({ publicado: 'bom', falhou: 'ruim', segurado: 'aviso', simulado: 'neutro', igual: 'neutro', adiado: 'neutro' } as const)[p.r]}>
    {{ publicado: 'Publicado', simulado: 'Simulado', igual: 'Igual', segurado: 'Segurado', falhou: 'Falhou', adiado: 'Adiado' }[p.r]}
  </Selo>
)
export const totais = (canais: ResumoCanal[]) => Object.fromEntries(RESULTADOS.map(({ id }) => [id, canais.reduce((s, c) => s + c[id], 0)])) as Record<Resultado, number>
export const descrever = (n: Record<Resultado, number>) => RESULTADOS.filter((r) => n[r.id]).map((r) => contar(r.id, n[r.id])).join(', ') || 'Nenhum anúncio'
export const Fatias = (p: { n: Record<Resultado, number>; className?: string }) => (
  <span className={`fatias ${p.className ?? ''}`} role="img" aria-label={descrever(p.n)} title={descrever(p.n)}>
    {RESULTADOS.map((r) => p.n[r.id] > 0 && <i key={r.id} className={`r-${r.id}`} style={{ flexGrow: p.n[r.id] }} />)}
  </span>
)

export const abrirCelula = (canal: number, produto: number) => ir(`${location.hash.slice(1).split('?')[0] || '/'}?celula=${canal}-${produto}`)

export const MODO: Record<Modo, string> = { desligado: 'Desligado', simulacao: 'Simulação', ativo: 'Ativo' }
export const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
export function faz(iso: string) {
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? (h < 10 ? `há ${h}h${String(min % 60).padStart(2, '0')}` : `há ${h} h`) : `há ${Math.floor(h / 24)} dias`
}
export const comSinal = (n: number) => (n > 0 ? `+${numero(n)}` : n < 0 ? `−${numero(-n)}` : '0')

export async function rodar(tipo: 'publicacao' | 'conferencia') {
  await tentar(async () => {
    const c = await api<ResumoCiclo>('/api/ciclos', 'POST', { tipo })
    mudou()
    if (tipo === 'conferencia') { const n = c.canais.reduce((s, x) => s + x.divergentes, 0); avisar(`${numero(n)} ${n === 1 ? 'divergência' : 'divergências'}`) }
    else avisar(`Ciclo ${c.id}: ${descrever(totais(c.canais))}`)
  })
}
/** Campo numérico inteiro; vazio vira null. */
export const inteiro = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : null)
