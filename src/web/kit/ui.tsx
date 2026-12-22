import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { useRota } from './rota.ts'

export type Tom = 'neutro' | 'bom' | 'aviso' | 'ruim' | 'destaque'

export function Casca(p: { nome: string; itens: { para: string; rotulo: string; conta?: number }[]; children: ReactNode; rodape?: ReactNode }) {
  const { caminho } = useRota()
  return (
    <div className="casca">
      <aside className="trilho">
        <a className="marca" href="#/"><i aria-hidden="true" />{p.nome}</a>
        <nav aria-label="Principal">
          {p.itens.map((i) => {
            const ativo = i.para === '/' ? caminho === '/' : caminho === i.para || caminho.startsWith(`${i.para}/`)
            return <a key={i.para} href={`#${i.para}`} aria-current={ativo ? 'page' : undefined}>{i.rotulo}{i.conta ? <b>{i.conta}</b> : null}</a>
          })}
        </nav>
        {p.rodape && <div className="trilho-pe">{p.rodape}</div>}
      </aside>
      <main>{p.children}</main>
    </div>
  )
}
export const Topo = (p: { titulo: string; sub?: ReactNode; children?: ReactNode }) => (
  <header className="topo"><div><h1>{p.titulo}</h1>{p.sub && <p>{p.sub}</p>}</div><div className="acoes">{p.children}</div></header>
)
export function Botao({ tipo = 'comum', pequeno, className = '', ...r }: ButtonHTMLAttributes<HTMLButtonElement> & { tipo?: 'comum' | 'primario' | 'perigo' | 'fantasma'; pequeno?: boolean }) {
  return <button type="button" {...r} className={`btn btn-${tipo} ${pequeno ? 'btn-p' : ''} ${className}`} />
}
export const Selo = (p: { tom?: Tom; children: ReactNode }) => <span className={`selo selo-${p.tom ?? 'neutro'}`}>{p.children}</span>
export const Cartao = (p: { titulo?: ReactNode; acao?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={`cartao ${p.className ?? ''}`}>{(p.titulo || p.acao) && <header><h2>{p.titulo}</h2>{p.acao}</header>}{p.children}</section>
)
export const Numeros = (p: { itens: { rotulo: string; valor: ReactNode; nota?: ReactNode; tom?: Tom }[] }) => (
  <dl className="numeros">{p.itens.map((i) => <div key={i.rotulo}><dt>{i.rotulo}</dt><dd>{i.valor}</dd>{i.nota && <small className={`tom-${i.tom ?? 'neutro'}`}>{i.nota}</small>}</div>)}</dl>
)
export interface Coluna<T> { titulo: string; ver: (l: T) => ReactNode; num?: boolean; largura?: string }
export function Tabela<T>(p: { linhas: T[]; colunas: Coluna<T>[]; chave: (l: T) => string | number; aoAbrir?: (l: T) => void; vazio?: string }) {
  if (!p.linhas.length) return <Vazio>{p.vazio ?? 'Nada por aqui'}</Vazio>
  return (
    <div className="rolagem"><table>
      <thead><tr>{p.colunas.map((c, i) => <th key={i} className={c.num ? 'num' : ''} style={{ width: c.largura }}>{c.titulo}</th>)}</tr></thead>
      <tbody>{p.linhas.map((l) => (
        <tr key={p.chave(l)} className={p.aoAbrir ? 'abre' : ''} tabIndex={p.aoAbrir ? 0 : undefined}
          onClick={p.aoAbrir && ((e) => { if (!(e.target as HTMLElement).closest('button,a,input,select')) p.aoAbrir!(l) })}
          onKeyDown={p.aoAbrir && ((e) => { if (e.key === 'Enter' && e.target === e.currentTarget) p.aoAbrir!(l) })}>
          {p.colunas.map((c, i) => <td key={i} className={c.num ? 'num' : ''}>{c.ver(l)}</td>)}
        </tr>))}</tbody>
    </table></div>
  )
}
export const Vazio = (p: { children: ReactNode }) => <div className="vazio">{p.children}</div>
export function Estado(p: { carregando: boolean; erro?: string; children: ReactNode }) {
  if (p.erro) return <div className="erro" role="alert">{p.erro}</div>
  if (p.carregando) return <div className="carregando" role="status" aria-label="Carregando"><i /><i /><i /></div>
  return <>{p.children}</>
}
export function Campo(p: { rotulo: string; dica?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className="campo"><label htmlFor={id}>{p.rotulo}</label>{p.children(id)}{p.dica && <small>{p.dica}</small>}</div>
}
export const Abas = <T extends string>(p: { itens: { id: T; rotulo: string; conta?: number }[]; atual: T; aoTrocar: (id: T) => void }) => (
  <div className="abas" role="tablist">{p.itens.map((i) => (
    <button type="button" role="tab" aria-selected={i.id === p.atual} key={i.id} onClick={() => p.aoTrocar(i.id)}><span data-rotulo={i.rotulo}>{i.rotulo}</span>{i.conta !== undefined && <b>{i.conta}</b>}</button>
  ))}</div>
)
export function Dialogo(p: { titulo: string; aoFechar: () => void; children: ReactNode; pe?: ReactNode; largo?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal() }, [])
  return (
    <dialog ref={ref} className={p.largo ? 'largo' : ''} aria-label={p.titulo} onCancel={(e) => { e.preventDefault(); p.aoFechar() }} onMouseDown={(e) => { if (e.target === ref.current) p.aoFechar() }}>
      <div className="dialogo"><header><h2>{p.titulo}</h2><Botao tipo="fantasma" pequeno aria-label="Fechar" onClick={p.aoFechar}>×</Botao></header><div className="dialogo-corpo">{p.children}</div>{p.pe && <footer>{p.pe}</footer>}</div>
    </dialog>
  )
}

type Aviso = { id: number; texto: string; tom: Tom }
let publicar: ((a: Aviso) => void) | undefined
let seq = 0
export const avisar = (texto: string, tom: Tom = 'bom') => publicar?.({ id: ++seq, texto, tom })
/** Roda a ação e mostra o erro da API na tela. Devolve se deu certo. */
export async function tentar(fn: () => Promise<unknown>, ok?: string) {
  try { await fn(); if (ok) avisar(ok); return true } catch (e) { avisar((e as Error).message, 'ruim'); return false }
}
export function Avisos() {
  const [lista, setLista] = useState<Aviso[]>([])
  useEffect(() => {
    publicar = (a) => { setLista((l) => [...l.slice(-3), a]); setTimeout(() => setLista((l) => l.filter((x) => x.id !== a.id)), 4500) }
    return () => { publicar = undefined }
  }, [])
  const caixa = useRef<HTMLDivElement>(null)
  // Um diálogo modal cobre o resto da página: reabrir como popover põe o aviso por cima dele.
  useEffect(() => {
    const c = caixa.current!
    if (c.matches(':popover-open')) c.hidePopover()
    if (lista.length) c.showPopover()
  }, [lista])
  return <div ref={caixa} popover="manual" className="avisos" aria-live="polite">{lista.map((a) => <div key={a.id} className={`aviso aviso-${a.tom}`}>{a.texto}</div>)}</div>
}
