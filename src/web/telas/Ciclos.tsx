import { useState } from 'react'
import type { Resultado } from '../../core/decisao.ts'
import type { DetalheCiclo } from '../../server/rotas/ciclos.ts'
import type { ResumoCiclo } from '../../server/repo.ts'
import { abrirCelula, descrever, Fatias, gravar, inteiro, MODO, RESULTADOS, SeloCausa, SeloResultado, totais, useVivo } from '../comum.tsx'
import { dataHora, numero } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { Abas, avisar, Botao, Cartao, Estado, Selo, Tabela, Topo } from '../kit/ui.tsx'

const duracao = (c: ResumoCiclo) => (c.fim ? `${((Date.parse(c.fim) - Date.parse(c.inicio)) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : '')
const ESTADO = { rodando: ['Rodando', 'destaque'], concluido: ['Concluído', 'bom'], falhou: ['Falhou', 'ruim'], interrompido: ['Interrompido', 'aviso'] } as const
const SeloEstado = ({ c }: { c: ResumoCiclo }) => <Selo tom={ESTADO[c.estado][1]}>{ESTADO[c.estado][0]}</Selo>
const divergentes = (c: ResumoCiclo) => c.canais.reduce((s, x) => s + x.divergentes, 0)

export function Ciclos() {
  const r = useVivo<ResumoCiclo[]>('/api/ciclos')
  return (
    <>
      <Topo titulo="Ciclos"><Automatico /></Topo>
      <Estado {...r}><Cartao><Tabela linhas={r.dados ?? []} chave={(c) => c.id} vazio="Nenhum ciclo ainda" aoAbrir={(c) => ir(`/ciclos/${c.id}`)} colunas={[
        { titulo: 'Ciclo', num: true, largura: '60px', ver: (c) => <a href={`#/ciclos/${c.id}`}>{c.id}</a> },
        { titulo: 'Início', ver: (c) => <span className="nq">{dataHora(c.inicio)}<small>{c.origem === 'manual' ? 'Manual' : 'Automático'}</small></span> },
        { titulo: 'Resultado', largura: '46%', ver: (c) => c.tipo === 'conferencia'
          ? <span className="mudo">Conferência, {numero(divergentes(c))} divergências</span>
          : <div className="resultado"><Fatias n={totais(c.canais)} /><small>{descrever(totais(c.canais))}</small></div> },
        { titulo: 'Duração', num: true, ver: duracao },
        { titulo: 'Estado', ver: (c) => <SeloEstado c={c} /> },
      ]} /></Cartao></Estado>
    </>
  )
}

function Automatico() {
  const r = useVivo<{ automatico: boolean; intervaloMin: number }>('/api/config')
  const [texto, setTexto] = useState<string | null>(null)
  if (!r.dados) return null
  const d = r.dados
  const salvar = (novo: typeof d) => gravar('/api/config', 'PUT', novo, novo.automatico ? `A cada ${novo.intervaloMin} min` : 'Automático desligado')
  const fechar = () => {
    const n = inteiro(texto ?? '')
    if (texto !== null && n !== d.intervaloMin) { if (n && n <= 1440) void salvar({ ...d, intervaloMin: n }); else avisar('Use de 1 a 1440 minutos', 'ruim') }
    setTexto(null)
  }
  return (
    <div className="automatico">
      <label><input type="checkbox" checked={d.automatico} onChange={() => void salvar({ ...d, automatico: !d.automatico })} />Automático a cada</label>
      <input aria-label="Intervalo em minutos" inputMode="numeric" value={texto ?? d.intervaloMin} onChange={(e) => setTexto(e.target.value)} onBlur={fechar} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} /> min
    </div>
  )
}

export function Ciclo({ id }: { id: string }) {
  const r = useVivo<DetalheCiclo>(`/api/ciclos/${encodeURIComponent(id)}`)
  const [aba, setAba] = useState<Resultado | 'todos'>('todos')
  const d = r.dados
  const n = d && totais(d.ciclo.canais)
  const itens = d?.itens.filter((i) => aba === 'todos' || i.resultado === aba) ?? []
  return (
    <>
      <Topo titulo={d?.ciclo.tipo === 'conferencia' ? `Conferência ${id}` : `Ciclo ${id}`} sub={d && `${dataHora(d.ciclo.inicio)}, ${duracao(d.ciclo)}`}>
        {d && <SeloEstado c={d.ciclo} />}<Botao onClick={() => ir('/ciclos')}>Voltar</Botao>
      </Topo>
      <Estado {...r}>{d && n && <>
        {d.ciclo.erro && <div className="erro">{d.ciclo.erro}</div>}
        <div className="faixas">{d.ciclo.canais.map((c) => (
          <section key={c.canalId}>
            <header><b>{d.nomes[c.canalId]}</b><Selo tom={c.modo === 'ativo' ? 'bom' : 'neutro'}>{MODO[c.modo]}</Selo></header>
            {d.ciclo.tipo === 'publicacao' && <><Fatias n={c} /><p>{descrever(c)}</p></>}
            <small className={c.nota ? 'tom-aviso' : 'mudo'}>{c.nota ?? (d.ciclo.tipo === 'conferencia' ? `${c.divergentes} divergências`
              : `${numero(c.chamadas)} chamadas${c.esperaMs ? `, ${numero(c.esperaMs)} ms de espera` : ''}`)}</small>
          </section>
        ))}</div>
        {d.ciclo.tipo === 'publicacao' && <>
          <Abas atual={aba} aoTrocar={setAba} itens={[{ id: 'todos' as const, rotulo: 'Todos', conta: d.itens.length },
            ...RESULTADOS.filter((x) => n[x.id]).map((x) => ({ id: x.id, rotulo: x.muitos[0]!.toUpperCase() + x.muitos.slice(1), conta: n[x.id] }))]} />
          <Cartao><Tabela linhas={itens} chave={(i) => `${i.canalId}-${i.produtoId}`} aoAbrir={(i) => abrirCelula(i.canalId, i.produtoId)} colunas={[
            { titulo: 'Produto', ver: (i) => <>{i.nome}<small>{i.sku}</small></> },
            { titulo: 'Canal', ver: (i) => <span className="nq">{d.nomes[i.canalId]}</span> },
            { titulo: 'Antes', num: true, ver: (i) => i.antes ?? '?' },
            { titulo: 'Esperado', num: true, ver: (i) => numero(i.esperado) },
            { titulo: 'Tentativas', num: true, ver: (i) => i.tentativas || '' },
            { titulo: 'Resultado', ver: (i) => <span className="linha-flex"><SeloResultado r={i.resultado} />{i.motivo && <SeloCausa causa={i.motivo} />}{i.erro && <small className={i.resultado === 'publicado' ? 'mudo' : 'tom-ruim'}>{i.erro}</small>}</span> },
          ]} /></Cartao>
        </>}
      </>}</Estado>
    </>
  )
}
