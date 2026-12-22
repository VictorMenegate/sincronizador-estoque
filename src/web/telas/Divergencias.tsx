import { useState } from 'react'
import type { Causa } from '../../core/decisao.ts'
import type { Divergencia } from '../../server/rotas/mapa.ts'
import { abrirCelula, CAUSA, comSinal, faz, gravar, rodar, SeloCausa, useVivo } from '../comum.tsx'
import { numero } from '../kit/formato.ts'
import { Botao, Cartao, Estado, Tabela, Topo } from '../kit/ui.tsx'

const chave = (d: Divergencia) => `${d.canalId}-${d.produtoId}`

export function Divergencias() {
  const r = useVivo<Divergencia[]>('/api/divergencias')
  const [escolhida, setCausa] = useState<Causa | null>(null)
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [ocupado, setOcupado] = useState(false)
  const todas = r.dados ?? []
  const contagem = new Map<Causa, number>()
  for (const d of todas) contagem.set(d.causa, (contagem.get(d.causa) ?? 0) + 1)
  // Liberar o último de uma causa esvazia o filtro: volta para todas.
  const causa = escolhida && contagem.has(escolhida) ? escolhida : null
  const lista = causa ? todas.filter((d) => d.causa === causa) : todas
  const escala = Math.max(1, ...todas.map((d) => Math.abs(d.noCanal - d.esperado)))
  const liberaveis = lista.filter((d) => d.liberavel)
  const escolhidas = liberaveis.filter((d) => marcadas.has(chave(d)))
  const tudo = liberaveis.length > 0 && escolhidas.length === liberaveis.length
  const alternar = (k: string) => setMarcadas((m) => { const n = new Set(m); if (!n.delete(k)) n.add(k); return n })
  const liberar = async () => {
    const itens = escolhidas.map((d) => ({ canalId: d.canalId, produtoId: d.produtoId, esperado: d.esperado }))
    if (await gravar('/api/liberacoes', 'POST', { itens }, `${itens.length === 1 ? '1 queda liberada' : `${itens.length} quedas liberadas`} para o próximo ciclo`)) setMarcadas(new Set())
  }
  return (
    <>
      <Topo titulo="Divergências">
        <Botao disabled={ocupado} onClick={async () => { setOcupado(true); await rodar('conferencia'); setOcupado(false) }}>Conferir</Botao>
        <Botao tipo="primario" disabled={!escolhidas.length} onClick={() => void liberar()}>Liberar {escolhidas.length || ''}</Botao>
      </Topo>
      <Estado {...r}>
        <div className="causas" role="group" aria-label="Causa">
          <button type="button" aria-pressed={causa === null} onClick={() => setCausa(null)}><b>{todas.length}</b>Todas</button>
          {[...contagem].sort((a, b) => b[1] - a[1]).map(([c, n]) => (
            <button type="button" key={c} aria-pressed={causa === c} onClick={() => setCausa(causa === c ? null : c)}><b>{n}</b>{CAUSA[c].nome}</button>
          ))}
        </div>
        <Cartao acao={liberaveis.length > 0 && <label className="marcar"><input type="checkbox" checked={tudo} onChange={() => setMarcadas(tudo ? new Set() : new Set(liberaveis.map(chave)))} />Marcar as {liberaveis.length} que esperam liberação</label>}>
          <Tabela linhas={lista} chave={chave} vazio="Todos os canais batem com o esperado" aoAbrir={(d) => abrirCelula(d.canalId, d.produtoId)} colunas={[
            { titulo: '', largura: '36px', ver: (d) => d.liberavel && <input type="checkbox" aria-label={`Marcar ${d.nome} em ${d.canal}`} checked={marcadas.has(chave(d))} onChange={() => alternar(chave(d))} /> },
            { titulo: 'Produto', ver: (d) => <>{d.nome}<small>{d.sku}</small></> },
            { titulo: 'Canal', ver: (d) => <span className="nq">{d.canal}</span> },
            { titulo: 'No canal', num: true, ver: (d) => numero(d.noCanal) },
            { titulo: 'Esperado', num: true, ver: (d) => numero(d.esperado) },
            { titulo: 'Diferença', largura: '190px', ver: (d) => <Pendulo valor={d.noCanal - d.esperado} escala={escala} /> },
            { titulo: 'Causa', ver: (d) => <SeloCausa causa={d.causa} /> },
            { titulo: 'Desde', num: true, ver: (d) => <span className="mudo">{d.desde ? faz(d.desde) : 'agora'}</span> },
          ]} />
        </Cartao>
      </Estado>
    </>
  )
}

/** Barra a partir do meio, em raiz quadrada: senão uma diferença de 169 apaga as de 3. */
function Pendulo({ valor, escala }: { valor: number; escala: number }) {
  const w = `${Math.sqrt(Math.abs(valor) / escala) * 50}%`
  return <div className="pendulo"><span><i className={valor > 0 ? 'mais' : 'menos'} style={valor > 0 ? { left: '50%', width: w } : { right: '50%', width: w }} /></span><b>{comSinal(valor)}</b></div>
}
