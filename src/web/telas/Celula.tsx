import { useEffect, useState } from 'react'
import type { DetalheCelula } from '../../server/rotas/mapa.ts'
import { comSinal, faz, gravar, hora, inteiro, SeloCausa, SeloResultado, useVivo } from '../comum.tsx'
import { numero } from '../kit/formato.ts'
import { avisar, Botao, Campo, Dialogo, Estado } from '../kit/ui.tsx'

type Anuncio = NonNullable<DetalheCelula['anuncio']>

function frase(d: DetalheCelula, a: Anuncio): string {
  const queda = a.noCanal ? Math.round(((a.noCanal - a.esperado) / a.noCanal) * 100) : 0
  if (a.decisao.acao === 'manter') return a.causa ? '' : 'O canal já mostra o número certo.'
  if (a.decisao.acao === 'simular') return `Em simulação: publicaria ${a.esperado}.`
  if (a.decisao.acao === 'publicar') {
    const vai = `O próximo ciclo publica ${a.esperado}.`
    if (a.piso !== null) return `Liberado. ${vai}`
    if (a.causa === 'mudou_no_canal') return `Deixamos ${a.publicado} e o canal agora mostra ${a.noCanal}. ${vai}`
    return a.causa === 'falha_envio' ? `O último envio falhou. ${vai}` : vai
  }
  switch (a.decisao.motivo) {
    case 'queda_brusca': return `Cairia ${queda}% de uma vez. Espera liberação.`
    case 'muitos_zeros': return 'Zeraria junto com muitos outros anúncios. Espera liberação.'
    case 'fonte_velha': return d.saldo.lidoEm ? `A fonte não lê este estoque ${faz(new Date(d.saldo.lidoEm).toISOString())}.` : 'A fonte nunca leu este estoque.'
    case 'fonte_futura': return 'A leitura da fonte está com data no futuro.'
    case 'canal_pausado': return `Canal pausado: ${d.canal.pausaMotivo?.toLowerCase()}.`
    case 'canal_desligado': return 'O canal está desligado.'
    default: return 'Ainda não foi possível ler o canal.'
  }
}

export function DetalheDaCelula(p: { canal: number; produto: number; aoFechar: () => void }) {
  const url = `/api/celulas/${p.canal}/${p.produto}`
  const r = useVivo<DetalheCelula>(url)
  const d = r.dados
  const a = d?.anuncio
  return (
    <Dialogo titulo={d ? `${d.produto.nome} em ${d.canal.nome}` : 'Anúncio'} aoFechar={p.aoFechar} largo pe={d && (
      !a ? <Botao tipo="primario" onClick={() => void gravar(`${url}/anuncio`, 'POST', undefined, 'Anúncio criado')}>Anunciar neste canal</Botao>
        : a.liberavel ? <Botao tipo="primario" onClick={() => void gravar('/api/liberacoes', 'POST', { itens: [{ canalId: p.canal, produtoId: p.produto, esperado: a.esperado }] }, `Liberado até ${a.esperado}`)}>Liberar queda para {a.esperado}</Botao> : null
    )}>
      <Estado {...r}>{d && (a ? <div className="celula">
        <div>
          <div className="contraste">
            <div><small>No canal</small><b>{a.noCanal === null ? '?' : numero(a.noCanal)}</b></div>
            <div><small>Esperado</small><b>{numero(a.esperado)}</b></div>
            {a.causa && <SeloCausa causa={a.causa} />}
          </div>
          <p className="frase">{frase(d, a)}</p>
          <Conta d={d} a={a} />
        </div>
        <div>
          <Regra key={`${a.fatiaPct}-${a.teto}`} url={url} a={a} padrao={d.canal.fatiaPct} />
          <MudarNoCanal url={url} atual={a.noCanal ?? 0} />
          <h3>Últimos ciclos</h3>
          <ul className="historico">{d.historico.map((h) => (
            <li key={h.cicloId}>
              <a href={`#/ciclos/${h.cicloId}`}>{hora(h.em)}</a>
              <span>{h.antes ?? '?'} → {h.esperado}{h.tentativas > 1 && <small> em {h.tentativas} tentativas</small>}</span>
              {h.resultado === 'segurado' && h.motivo ? <SeloCausa causa={h.motivo} /> : <SeloResultado r={h.resultado} />}
            </li>
          ))}{!d.historico.length && <li className="mudo">Nenhum ainda</li>}</ul>
        </div>
      </div> : <p className="frase">Sem anúncio neste canal. Vendável agora: {numero(d.saldo.vendavel)}.</p>)}</Estado>
    </Dialogo>
  )
}

function Conta({ d, a }: { d: DetalheCelula; a: Anuncio }) {
  const s = d.saldo
  const kit = d.produto.tipo === 'kit'
  const base = kit
    ? [{ rotulo: 'Kits que dá para montar', efeito: s.vendavel + d.produto.seguranca, nota: d.produto.limitante && `Limitado por ${d.produto.limitante}` }]
    : [{ rotulo: 'Físico', efeito: s.fisico, nota: null }, { rotulo: 'Reservado', efeito: -s.reservado, nota: s.falta ? `Faltam ${s.falta}` : null }]
  const seguranca = Math.min(d.produto.seguranca, kit ? s.vendavel + d.produto.seguranca : s.livre)
  const passos = [...base, ...(seguranca ? [{ rotulo: 'Reserva de segurança', efeito: -seguranca, nota: null }] : []), ...a.passos.map((x) => ({ ...x, nota: null }))]
  return (
    <table className="conta"><tbody>
      {passos.map((x, n) => <tr key={x.rotulo}><th scope="row">{x.rotulo}{x.nota && <small>{x.nota}</small>}</th><td className="num">{n === 0 ? numero(x.efeito) : x.efeito === 0 ? '0' : comSinal(x.efeito)}</td></tr>)}
      <tr><th scope="row">Esperado no canal</th><td className="num">{numero(a.esperado)}</td></tr>
    </tbody></table>
  )
}

function Regra({ url, a, padrao }: { url: string; a: Anuncio; padrao: number }) {
  const [fatia, setFatia] = useState(a.fatiaPct?.toString() ?? '')
  const [teto, setTeto] = useState(a.teto?.toString() ?? '')
  const igual = fatia === (a.fatiaPct?.toString() ?? '') && teto === (a.teto?.toString() ?? '')
  const salvar = () => {
    const f = inteiro(fatia), t = inteiro(teto)
    if ((fatia && (f === null || f > 100)) || (teto && t === null)) return avisar('Use números inteiros; a fatia vai até 100', 'ruim')
    void gravar(`${url}/regra`, 'PUT', { fatiaPct: f, teto: t }, 'Regra gravada')
  }
  return (
    <form className="dupla" onSubmit={(e) => { e.preventDefault(); salvar() }}>
      <Campo rotulo="Fatia (%)">{(id) => <input id={id} inputMode="numeric" placeholder={`${padrao} do canal`} value={fatia} onChange={(e) => setFatia(e.target.value)} />}</Campo>
      <Campo rotulo="Teto">{(id) => <input id={id} inputMode="numeric" placeholder="Sem teto" value={teto} onChange={(e) => setTeto(e.target.value)} />}</Campo>
      <Botao type="submit" disabled={igual}>Salvar</Botao>
    </form>
  )
}

function MudarNoCanal({ url, atual }: { url: string; atual: number }) {
  const [v, setV] = useState(String(atual))
  useEffect(() => setV(String(atual)), [atual])
  const n = inteiro(v)
  return (
    <form className="dupla simulador" onSubmit={(e) => { e.preventDefault(); if (n !== null) void gravar(`${url}/remoto`, 'PUT', { quantidade: n }, 'Mudou no canal. Aparece na próxima leitura.') }}>
      <Campo rotulo="Simular edição no canal">{(id) => <input id={id} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />}</Campo>
      <Botao type="submit" disabled={n === null}>Mudar</Botao>
    </form>
  )
}
