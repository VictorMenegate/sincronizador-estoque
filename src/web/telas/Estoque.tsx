import { useState } from 'react'
import type { Movimento, ItemEstoque, ReservaLinha, TelaEstoque } from '../../server/rotas/estoque.ts'
import type { CanalComAnuncios } from '../../server/rotas/canais.ts'
import { comSinal, faz, gravar, inteiro, useVivo } from '../comum.tsx'
import { dataHora, numero } from '../kit/formato.ts'
import { ir, useRota } from '../kit/rota.ts'
import { Abas, avisar, Botao, Campo, Cartao, Dialogo, Estado, Selo, Tabela, Topo } from '../kit/ui.tsx'

type Aberto = { tipo: 'novo' } | { tipo: 'reserva' } | { tipo: 'produto'; id: number } | null

export function Estoque() {
  const r = useVivo<TelaEstoque>('/api/estoque')
  const reservas = useVivo<ReservaLinha[]>('/api/reservas')
  const aba = useRota().busca.get('aba') === 'reservas' ? 'reservas' : 'produtos'
  const [aberto, setAberto] = useState<Aberto>(null)
  const d = r.dados
  const item = aberto?.tipo === 'produto' ? d?.produtos.find((p) => p.id === aberto.id) : undefined
  const fechar = () => setAberto(null)
  return (
    <>
      <Topo titulo="Estoque">
        <Botao onClick={() => setAberto({ tipo: 'novo' })}>Novo produto</Botao>
        <Botao tipo="primario" onClick={() => setAberto({ tipo: 'reserva' })}>Reservar</Botao>
      </Topo>
      <Estado {...r}>{d && <>
        <div className="fontes">{d.fontes.map((f) => (
          <section key={f.id} className={f.parada ? 'parada' : ''}>
            <div><b>{f.nome}</b><small>{f.produtos} produtos, lida {f.lidaEm ? faz(f.lidaEm) : 'nunca'}</small></div>
            <Selo tom={f.parada ? 'ruim' : 'bom'}>{f.parada ? 'Parada' : 'Lendo'}</Selo>
            <Botao pequeno onClick={() => void gravar(`/api/fontes/${f.id}`, 'PATCH', { parada: !f.parada }, f.parada ? 'Volta a ler no próximo ciclo' : 'Fonte parada')}>{f.parada ? 'Religar' : 'Parar'}</Botao>
          </section>
        ))}</div>
        <Abas atual={aba} aoTrocar={(a) => ir(a === 'reservas' ? '/estoque?aba=reservas' : '/estoque')} itens={[
          { id: 'produtos', rotulo: 'Produtos', conta: d.produtos.length },
          { id: 'reservas', rotulo: 'Reservas', conta: reservas.dados?.filter((x) => x.estado === 'aberta').length ?? 0 },
        ]} />
        <Cartao>{aba === 'produtos' ? <Produtos lista={d.produtos} aoAbrir={(id) => setAberto({ tipo: 'produto', id })} /> : <Estado {...reservas}><Reservas lista={reservas.dados ?? []} /></Estado>}</Cartao>
        {aberto?.tipo === 'novo' && <Novo d={d} aoFechar={fechar} />}
        {aberto?.tipo === 'reserva' && <Reservar d={d} aoFechar={fechar} />}
        {item && <Produto key={item.id} p={item} d={d} aoFechar={fechar} />}
      </>}</Estado>
    </>
  )
}

const Produtos = ({ lista, aoAbrir }: { lista: ItemEstoque[]; aoAbrir: (id: number) => void }) => {
  const nome = new Map(lista.map((p) => [p.id, p.nome]))
  return <Tabela linhas={lista} chave={(p) => p.id} aoAbrir={(p) => aoAbrir(p.id)} colunas={[
    { titulo: 'Produto', ver: (p) => <>{p.nome}<small>{p.sku}</small></> },
    { titulo: 'Composição do saldo', largura: '34%', ver: (p) => p.tipo === 'kit'
      ? <span className="mudo">{p.componentes.map((c) => `${c.quantidade} ${nome.get(c.id)}`).join(' + ')}</span> : <Prateleira p={p} /> },
    { titulo: 'Físico', num: true, ver: (p) => p.tipo === 'kit' ? '' : numero(p.fisico) },
    { titulo: 'Reservado', num: true, ver: (p) => p.tipo === 'kit' ? '' : numero(p.saldo.reservado) },
    { titulo: 'Segurança', num: true, ver: (p) => numero(p.seguranca) },
    { titulo: 'Vendável', num: true, ver: (p) => p.saldo.falta ? <Selo tom="ruim">Faltam {p.saldo.falta}</Selo> : <b>{numero(p.saldo.vendavel)}</b> },
    { titulo: 'Leitura', num: true, ver: (p) => <span className="mudo">{p.saldo.lidoEm ? faz(new Date(p.saldo.lidoEm).toISOString()) : 'nunca'}</span> },
  ]} />
}
function Prateleira({ p }: { p: ItemEstoque }) {
  const { reservado, vendavel, livre } = p.saldo
  const texto = `${reservado} reservados, ${livre - vendavel} de segurança, ${vendavel} vendáveis`
  return <span className="fatias prateleira" role="img" aria-label={texto} title={texto}>
    {reservado > 0 && <i className="e-reservado" style={{ flexGrow: Math.min(reservado, p.fisico) }} />}
    {livre > vendavel && <i className="e-seguranca" style={{ flexGrow: livre - vendavel }} />}
    {vendavel > 0 && <i className="e-vendavel" style={{ flexGrow: vendavel }} />}
  </span>
}

const Reservas = ({ lista }: { lista: ReservaLinha[] }) => <Tabela linhas={lista} chave={(r) => r.id} vazio="Nenhuma reserva" colunas={[
  { titulo: 'Pedido', ver: (r) => <span className="nq">{r.pedido}<small>{dataHora(r.criadaEm)}</small></span> },
  { titulo: 'Produto', ver: (r) => <>{r.nome}<small>{r.sku}</small></> },
  { titulo: 'Origem', ver: (r) => <span className="nq">{r.canal ?? 'Manual'}</span> },
  { titulo: 'Quantidade', num: true, ver: (r) => numero(r.quantidade) },
  { titulo: 'Estado', ver: (r) => <Selo tom={r.estado === 'aberta' ? 'destaque' : r.estado === 'baixada' ? 'bom' : 'neutro'}>{{ aberta: 'Aberta', baixada: 'Baixada', cancelada: 'Cancelada' }[r.estado]}</Selo> },
  { titulo: '', num: true, ver: (r) => r.estado === 'aberta' && <span className="linha-flex fim">
    <Botao pequeno onClick={() => void gravar(`/api/reservas/${r.id}/baixar`, 'POST', undefined, 'Saiu do estoque')}>Baixar</Botao>
    <Botao pequeno tipo="fantasma" onClick={() => void gravar(`/api/reservas/${r.id}/cancelar`, 'POST', undefined, 'Reserva cancelada')}>Cancelar</Botao></span> },
]} />

const num = (rotulo: string, valor: string, set: (v: string) => void) => (
  <Campo rotulo={rotulo}>{(id) => <input id={id} inputMode="numeric" value={valor} onChange={(e) => set(e.target.value)} />}</Campo>
)
interface Peca { id: number; quantidade: string }
const pecasValidas = (l: Peca[]) => l.map((c) => ({ id: c.id, quantidade: inteiro(c.quantidade) ?? 0 }))

function Componentes({ d, lista, set }: { d: TelaEstoque; lista: Peca[]; set: (l: Peca[]) => void }) {
  const simples = d.produtos.filter((p) => p.tipo === 'simples')
  const livres = simples.filter((p) => !lista.some((c) => c.id === p.id))
  return (
    <div className="campo"><h3>Componentes</h3>
      {lista.map((c, n) => (
        <div className="peca" key={n}>
          <input aria-label="Quantidade" inputMode="numeric" value={c.quantidade} onChange={(e) => set(lista.map((x, m) => (m === n ? { ...x, quantidade: e.target.value } : x)))} />
          <select aria-label="Componente" value={c.id} onChange={(e) => set(lista.map((x, m) => (m === n ? { ...x, id: Number(e.target.value) } : x)))}>
            {simples.filter((p) => p.id === c.id || livres.includes(p)).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
          <Botao tipo="fantasma" pequeno aria-label="Tirar componente" disabled={lista.length === 1} onClick={() => set(lista.filter((_, m) => m !== n))}>×</Botao>
        </div>
      ))}
      <div><Botao pequeno disabled={!livres.length} onClick={() => set([...lista, { id: livres[0]!.id, quantidade: '1' }])}>Adicionar</Botao></div>
    </div>
  )
}

function Novo({ d, aoFechar }: { d: TelaEstoque; aoFechar: () => void }) {
  const [tipo, setTipo] = useState<'simples' | 'kit'>('simples')
  const [sku, setSku] = useState('')
  const [nome, setNome] = useState('')
  const [fisico, setFisico] = useState('0')
  const [seguranca, setSeguranca] = useState('0')
  const [fonteId, setFonte] = useState(d.fontes[0]?.id ?? 1)
  const [pecas, setPecas] = useState<Peca[]>([{ id: d.produtos.find((p) => p.tipo === 'simples')?.id ?? 0, quantidade: '1' }])
  const criar = async () => {
    const s = inteiro(seguranca), f = inteiro(fisico)
    if (s === null || f === null) return avisar('Use números inteiros', 'ruim')
    const corpo = tipo === 'kit' ? { tipo, sku, nome, seguranca: s, componentes: pecasValidas(pecas) } : { tipo, sku, nome, seguranca: s, fisico: f, fonteId }
    if (await gravar('/api/produtos', 'POST', corpo, 'Produto criado')) aoFechar()
  }
  return (
    <Dialogo titulo="Novo produto" aoFechar={aoFechar} pe={<Botao tipo="primario" disabled={!sku.trim() || !nome.trim()} onClick={() => void criar()}>Criar</Botao>}>
      <div className="segmentos" role="group" aria-label="Tipo">{(['simples', 'kit'] as const).map((t) => <button key={t} type="button" aria-pressed={tipo === t} onClick={() => setTipo(t)}>{t === 'kit' ? 'Kit' : 'Simples'}</button>)}</div>
      <Campo rotulo="Nome">{(id) => <input id={id} value={nome} onChange={(e) => setNome(e.target.value)} />}</Campo>
      <div className="grade g3">
        <Campo rotulo="SKU">{(id) => <input id={id} value={sku} onChange={(e) => setSku(e.target.value.toUpperCase())} />}</Campo>
        {num('Reserva de segurança', seguranca, setSeguranca)}
        {tipo === 'simples' && num('Físico', fisico, setFisico)}
        {tipo === 'simples' && <Campo rotulo="Fonte">{(id) => <select id={id} value={fonteId} onChange={(e) => setFonte(Number(e.target.value))}>{d.fontes.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</select>}</Campo>}
      </div>
      {tipo === 'kit' && <Componentes d={d} lista={pecas} set={setPecas} />}
    </Dialogo>
  )
}

function Produto({ p, d, aoFechar }: { p: ItemEstoque; d: TelaEstoque; aoFechar: () => void }) {
  const mov = useVivo<Movimento[]>(`/api/produtos/${p.id}/movimentos`)
  const [nome, setNome] = useState(p.nome)
  const [seguranca, setSeguranca] = useState(String(p.seguranca))
  const [pecas, setPecas] = useState<Peca[]>(p.componentes.map((c) => ({ id: c.id, quantidade: String(c.quantidade) })))
  const [contado, setContado] = useState('')
  const [motivo, setMotivo] = useState('Contagem')
  // Congela o saldo que a pessoa viu ao abrir: se mudar no meio, a contagem é recusada.
  const [visto, setVisto] = useState(p.fisico)
  const salvar = () => {
    const s = inteiro(seguranca)
    if (s === null) return avisar('Use números inteiros', 'ruim')
    void gravar(`/api/produtos/${p.id}`, 'PUT', { nome, seguranca: s, ...(p.tipo === 'kit' ? { componentes: pecasValidas(pecas) } : {}) }, 'Produto gravado')
  }
  const contar = async () => {
    const n = inteiro(contado)
    if (n === null) return avisar('Informe a quantidade contada', 'ruim')
    if (await gravar(`/api/produtos/${p.id}/contagem`, 'POST', { fisico: n, visto, motivo }, 'Contagem gravada')) { setVisto(n); setContado('') } else setVisto(p.fisico)
  }
  return (
    <Dialogo titulo={`${p.nome} (${p.sku})`} aoFechar={aoFechar} pe={<Botao tipo="primario" onClick={salvar}>Salvar</Botao>}>
      <Campo rotulo="Nome">{(id) => <input id={id} value={nome} onChange={(e) => setNome(e.target.value)} />}</Campo>
      {num('Reserva de segurança', seguranca, setSeguranca)}
      {p.tipo === 'kit' ? <Componentes d={d} lista={pecas} set={setPecas} /> : <>
        <form className="dupla caixa" onSubmit={(e) => { e.preventDefault(); void contar() }}>
          {num(`Contado (sistema: ${numero(p.fisico)})`, contado, setContado)}
          <Campo rotulo="Motivo">{(id) => <input id={id} value={motivo} onChange={(e) => setMotivo(e.target.value)} />}</Campo>
          <Botao type="submit" disabled={!contado || !motivo.trim()}>Gravar</Botao>
        </form>
        <h3>Movimentos</h3>
        <Estado {...mov}><ul className="historico">{mov.dados?.map((m) => <li key={m.id}><span>{dataHora(m.em)}</span><span>{m.motivo}</span><b>{comSinal(m.delta)}</b></li>)}</ul></Estado>
      </>}
    </Dialogo>
  )
}

function Reservar({ d, aoFechar }: { d: TelaEstoque; aoFechar: () => void }) {
  const canais = useVivo<CanalComAnuncios[]>('/api/canais')
  const [produtoId, setProduto] = useState(d.produtos[0]?.id ?? 0)
  const [canal, setCanal] = useState('')
  const [quantidade, setQtd] = useState('1')
  const [pedido, setPedido] = useState('')
  const p = d.produtos.find((x) => x.id === produtoId)
  const criar = async () => {
    const corpo = { produtoId, quantidade: inteiro(quantidade) ?? 0, pedido, canalId: canal ? Number(canal) : null }
    if (await gravar('/api/reservas', 'POST', corpo, 'Reservado')) aoFechar()
  }
  return (
    <Dialogo titulo="Reservar" aoFechar={aoFechar} pe={<Botao tipo="primario" disabled={!pedido.trim() || !inteiro(quantidade)} onClick={() => void criar()}>Reservar</Botao>}>
      <Campo rotulo="Produto" dica={p && `${numero(p.saldo.livre)} livres`}>{(id) => <select id={id} value={produtoId} onChange={(e) => setProduto(Number(e.target.value))}>{d.produtos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select>}</Campo>
      <Campo rotulo="Origem" dica={canal ? 'Venda do canal entra mesmo sem saldo' : undefined}>{(id) => <select id={id} value={canal} onChange={(e) => setCanal(e.target.value)}><option value="">Manual</option>{canais.dados?.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>}</Campo>
      <div className="grade g3">
        <Campo rotulo="Pedido">{(id) => <input id={id} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="P-0001" />}</Campo>
        {num('Quantidade', quantidade, setQtd)}
      </div>
    </Dialogo>
  )
}
