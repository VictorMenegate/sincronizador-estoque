import { useState } from 'react'
import type { Celula, Mapa as Dados } from '../../server/rotas/mapa.ts'
import type { ResumoCiclo } from '../../server/repo.ts'
import { abrirCelula, CAUSA, comSinal, contar, descrever, Fatias, faz, hora, MODO, rodar, totais, useVivo } from '../comum.tsx'
import { numero } from '../kit/formato.ts'
import { Botao, Estado, Selo, Topo, Vazio } from '../kit/ui.tsx'

type Filtro = 'todos' | 'diferenca' | 'segurados'

/** Intensidade pela diferença relativa: 5 a mais em 10 é grave, em 200 é ruído. */
export function calor(noCanal: number | null, esperado: number) {
  if (noCanal === null) return 'nada'
  if (noCanal === esperado) return 'certo'
  const f = Math.abs(noCanal - esperado) / Math.max(noCanal, esperado)
  return `${noCanal > esperado ? 'mais' : 'menos'}-${f <= 0.15 ? 1 : f <= 0.5 ? 2 : 3}`
}
const freada = (c: Celula) => c.segurado && c.causa !== null && c.causa !== 'canal_pausado'

export function Mapa() {
  const mapa = useVivo<Dados>('/api/mapa')
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const acao = async (tipo: 'publicacao' | 'conferencia') => { setOcupado(true); await rodar(tipo); setOcupado(false) }
  return (
    <>
      <Topo titulo="Canal × esperado">
        <Botao disabled={ocupado} onClick={() => void acao('conferencia')}>Conferir</Botao>
        <Botao tipo="primario" disabled={ocupado || mapa.dados?.rodando} onClick={() => void acao('publicacao')}>{ocupado || mapa.dados?.rodando ? 'Rodando' : 'Rodar ciclo'}</Botao>
      </Topo>
      <Estado {...mapa}>{mapa.dados && <>
        <UltimoCiclo d={mapa.dados} />
        <div className="barra">
          <input type="search" aria-label="Buscar produto" placeholder="Produto ou SKU" value={texto} onChange={(e) => setTexto(e.target.value)} />
          <div className="segmentos" role="group" aria-label="Filtro">
            {([['todos', 'Todos'], ['diferenca', 'Com diferença'], ['segurados', 'Segurados']] as const).map(([id, nome]) =>
              <button key={id} type="button" aria-pressed={filtro === id} onClick={() => setFiltro(id)}>{nome}</button>)}
          </div>
          <Legenda />
        </div>
        <Grade d={mapa.dados} filtro={filtro} texto={texto} />
      </>}</Estado>
    </>
  )
}

function UltimoCiclo({ d }: { d: Dados }) {
  const u = d.ciclos.at(-1)
  if (!u) return <Vazio>Nenhum ciclo ainda</Vazio>
  const n = totais(u.canais)
  const maior = Math.max(1, ...d.ciclos.map((c) => { const t = totais(c.canais); return t.publicado + t.segurado + t.falhou + t.adiado }))
  return (
    <section className="pulso" aria-label="Último ciclo">
      <div className="pulso-agora">
        <small>Último ciclo, {faz(u.inicio)}</small>
        <p>{(['publicado', 'segurado', 'falhou', 'adiado'] as const).map((r) => (n[r] > 0 || r === 'publicado') && <span key={r} className={`t-${r}`}><b>{numero(n[r])}</b> {contar(r, n[r]).replace(/^\S+ /, '')}</span>)}</p>
        <small>{d.automatico ? `Próximo às ${hora(new Date(Date.parse(u.inicio) + d.intervaloMin * 60_000).toISOString())}` : 'Automático desligado'}</small>
      </div>
      <div className="fita">
        {d.ciclos.map((c) => <Coluna key={c.id} c={c} maior={maior} />)}
      </div>
    </section>
  )
}
function Coluna({ c, maior }: { c: ResumoCiclo; maior: number }) {
  const n = totais(c.canais)
  const texto = `Ciclo ${c.id}, ${hora(c.inicio)}: ${descrever(n)}`
  return (
    <a href={`#/ciclos/${c.id}`} title={texto} aria-label={texto}>
      <span>{(['falhou', 'adiado', 'segurado', 'publicado'] as const).map((r) => n[r] > 0 && <i key={r} className={`r-${r}`} style={{ height: `${(n[r] / maior) * 100}%` }} />)}</span>
      <small>{hora(c.inicio)}</small>
    </a>
  )
}

const Legenda = () => (
  <div className="legenda">
    <span>Falta no canal</span>
    <i className="c-menos-3" /><i className="c-menos-2" /><i className="c-menos-1" /><i className="c-certo" /><i className="c-mais-1" /><i className="c-mais-2" /><i className="c-mais-3" />
    <span>Sobra no canal</span>
    <i className="c-certo freada" /><span>Segurado</span>
  </div>
)

function Grade({ d, filtro, texto }: { d: Dados; filtro: Filtro; texto: string }) {
  const t = texto.trim().toLowerCase()
  const ligados = new Set(d.canais.filter((c) => c.modo !== 'desligado').map((c) => c.id))
  const linhas = d.linhas.filter((l) => (!t || `${l.nome} ${l.sku}`.toLowerCase().includes(t))
    && (filtro === 'todos' || l.celulas.some((c) => ligados.has(c.canalId) && (filtro === 'diferenca' ? c.causa !== null : freada(c)))))
  const u = d.ciclos.at(-1)
  return (
    <div className="calor"><table>
      <thead><tr>
        <th scope="col">Produto</th><th scope="col" className="vendavel">Vendável</th>
        {d.canais.map((c) => {
          const r = u?.canais.find((x) => x.canalId === c.id)
          return (
            <th scope="col" key={c.id}>
              <a href={`#/canais?canal=${c.id}`}>{c.nome}</a>
              {c.pausado ? <Selo tom="ruim">Pausado</Selo> : <Selo tom={c.modo === 'ativo' ? 'bom' : 'neutro'}>{MODO[c.modo]}</Selo>}
              {r ? <Fatias n={r} /> : <span className="fatias" />}
            </th>
          )
        })}
      </tr></thead>
      <tbody>{linhas.map((l) => (
        <tr key={l.id}>
          <th scope="row"><b>{l.nome}</b><small>{l.sku}</small></th>
          <td className="vendavel">{numero(l.vendavel)}</td>
          {d.canais.map((c) => {
            const x = l.celulas.find((y) => y.canalId === c.id)
            const abrir = () => abrirCelula(c.id, l.id)
            if (!x) return <td key={c.id}><button type="button" className="c-fora" aria-label={`${l.nome} em ${c.nome}: sem anúncio`} onClick={abrir} /></td>
            const off = c.modo === 'desligado'
            const dif = x.noCanal === null ? 0 : x.noCanal - x.esperado
            const legenda = `${l.nome} em ${c.nome}: ${x.noCanal ?? 'sem leitura'}, esperado ${x.esperado}${x.causa ? `. ${CAUSA[x.causa].nome}` : ''}`
            return (
              <td key={c.id}>
                <button type="button" title={legenda} aria-label={legenda} onClick={abrir}
                  className={`c-${off ? 'nada' : calor(x.noCanal, x.esperado)} ${freada(x) && !off ? 'freada' : ''} ${c.pausado ? 'apagada' : ''}`}>
                  {off || x.noCanal === null ? <span className="mudo">{x.esperado}</span> : <><b>{numero(x.noCanal)}</b>{dif !== 0 && <small>{comSinal(dif)}</small>}</>}
                </button>
              </td>
            )
          })}
        </tr>
      ))}</tbody>
    </table>{!linhas.length && <Vazio>Nenhum produto</Vazio>}</div>
  )
}
