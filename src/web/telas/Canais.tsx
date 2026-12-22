import { useEffect, useState } from 'react'
import type { Modo } from '../../core/decisao.ts'
import type { CanalComAnuncios } from '../../server/rotas/canais.ts'
import { gravar, hora, inteiro, MODO, useVivo } from '../comum.tsx'
import { api } from '../kit/api.ts'
import { ir, useRota } from '../kit/rota.ts'
import { avisar, Botao, Campo, Dialogo, Estado, Selo, Topo } from '../kit/ui.tsx'

const corpoDe = (c: CanalComAnuncios) => ({ modo: c.modo, seguranca: c.seguranca, fatiaPct: c.fatiaPct, chamadasMax: c.chamadasMax, freios: c.freios })

export function Canais() {
  const r = useVivo<CanalComAnuncios[]>('/api/canais')
  const { busca } = useRota()
  const escolhido = r.dados?.find((c) => String(c.id) === busca.get('canal'))
  return (
    <>
      <Topo titulo="Canais" />
      <Estado {...r}><div className="canais">{r.dados?.map((c) => <CartaoCanal key={c.id} c={c} />)}</div></Estado>
      {escolhido && <Ajustes key={escolhido.id} c={escolhido} aoFechar={() => ir('/canais')} />}
    </>
  )
}

function CartaoCanal({ c }: { c: CanalComAnuncios }) {
  const f = c.freios
  const pausar = () => c.pausado
    ? gravar(`/api/canais/${c.id}/pausa`, 'DELETE', undefined, `${c.nome} retomado`)
    : gravar(`/api/canais/${c.id}/pausa`, 'POST', { motivo: 'Pausa manual', minutos: null }, `${c.nome} pausado`)
  return (
    <section className={`canal ${c.modo === 'desligado' ? 'apagado' : ''}`}>
      <header><h2>{c.nome}</h2><span className="mudo">{c.anuncios} anúncios</span></header>
      <div className="segmentos" role="group" aria-label={`Modo de ${c.nome}`}>
        {(['desligado', 'simulacao', 'ativo'] as const).map((m: Modo) => (
          <button key={m} type="button" aria-pressed={c.modo === m} onClick={() => { if (c.modo !== m) void gravar(`/api/canais/${c.id}`, 'PUT', { ...corpoDe(c), modo: m }, `${c.nome}: ${MODO[m].toLowerCase()}`) }}>{MODO[m]}</button>
        ))}
      </div>
      {(c.pausado || c.simulador.fora) && <div className="aviso-canal">
        {c.pausado && <><Selo tom="ruim">Pausado{c.pausa?.ate ? ` até ${hora(new Date(c.pausa.ate).toISOString())}` : ''}</Selo><small>{c.pausa?.motivo}</small></>}
        {c.simulador.fora && <Selo tom="aviso">Fora do ar</Selo>}
      </div>}
      <div className="porcao" aria-hidden="true"><i style={{ width: `${c.fatiaPct}%` }} /></div>
      <dl>
        <div><dt>Fatia</dt><dd>{c.fatiaPct}%</dd></div><div><dt>Segurança</dt><dd>{c.seguranca}</dd></div>
        <div><dt>Queda brusca</dt><dd>{f.quedaPct}%, desde {f.quedaMinimo}</dd></div><div><dt>Zeros por ciclo</dt><dd>{f.zerosPct}%, mais de {f.zerosMinimo}</dd></div>
        <div><dt>Leitura vale</dt><dd>{f.fonteVelhaMin} min</dd></div><div><dt>Chamadas por ciclo</dt><dd>{c.chamadasMax}</dd></div>
      </dl>
      <footer><Botao onClick={() => ir(`/canais?canal=${c.id}`)}>Ajustar</Botao><Botao tipo={c.pausado ? 'comum' : 'fantasma'} onClick={() => void pausar()}>{c.pausado ? 'Retomar' : 'Pausar'}</Botao></footer>
    </section>
  )
}

const CAMPOS = [
  ['fatiaPct', 'Fatia (%)'], ['seguranca', 'Segurança do canal'], ['quedaPct', 'Queda brusca (%)'], ['quedaMinimo', 'Julgar queda a partir de'],
  ['zerosPct', 'Zeros por ciclo (%)'], ['zerosMinimo', 'Zeros sempre aceitos'], ['fonteVelhaMin', 'Leitura vale (min)'], ['chamadasMax', 'Chamadas por ciclo'],
] as const
type Chave = (typeof CAMPOS)[number][0]

function Ajustes({ c, aoFechar }: { c: CanalComAnuncios; aoFechar: () => void }) {
  const [v, setV] = useState<Record<Chave, string>>(() => ({
    fatiaPct: String(c.fatiaPct), seguranca: String(c.seguranca), chamadasMax: String(c.chamadasMax), quedaPct: String(c.freios.quedaPct), quedaMinimo: String(c.freios.quedaMinimo),
    zerosPct: String(c.freios.zerosPct), zerosMinimo: String(c.freios.zerosMinimo), fonteVelhaMin: String(c.freios.fonteVelhaMin),
  }))
  const [falha, setFalha] = useState(String(c.simulador.falhaPct))
  const [rajada, setRajada] = useState(String(c.simulador.rajada))
  const [fora, setFora] = useState(c.simulador.fora)
  const [previa, setPrevia] = useState<{ mudam: number; quedas: number; zeros: number } | null>(null)
  const n = Object.fromEntries(CAMPOS.map(([k]) => [k, inteiro(v[k])])) as Record<Chave, number | null>
  const corpo = JSON.stringify({ seguranca: n.seguranca, fatiaPct: n.fatiaPct, quedaPct: n.quedaPct, quedaMinimo: n.quedaMinimo, zerosPct: n.zerosPct, zerosMinimo: n.zerosMinimo })
  useEffect(() => {
    let vale = true
    const t = setTimeout(() => {
      api<NonNullable<typeof previa>>(`/api/canais/${c.id}/previa`, 'POST', JSON.parse(corpo)).then((r) => { if (vale) setPrevia(r) }, () => { if (vale) setPrevia(null) })
    }, 120)
    return () => { vale = false; clearTimeout(t) }
  }, [c.id, corpo])
  const salvar = async () => {
    if (Object.values(n).includes(null) || inteiro(falha) === null || inteiro(rajada) === null) return avisar('Use números inteiros', 'ruim')
    const { fatiaPct, seguranca, chamadasMax, ...freios } = n
    if (await gravar(`/api/canais/${c.id}`, 'PUT', { modo: c.modo, fatiaPct, seguranca, chamadasMax, freios })
      && await gravar(`/api/canais/${c.id}/simulador`, 'PUT', { falhaPct: inteiro(falha), rajada: inteiro(rajada), fora }, `${c.nome} ajustado`)) aoFechar()
  }
  return (
    <Dialogo titulo={c.nome} largo aoFechar={aoFechar} pe={<Botao tipo="primario" onClick={() => void salvar()}>Salvar</Botao>}>
      <div className="ajustes">{CAMPOS.map(([k, rotulo]) => <Campo key={k} rotulo={rotulo}>{(id) => <input id={id} inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}</Campo>)}</div>
      <p className="previa" aria-live="polite">{previa ? <><span><b>{previa.mudam}</b> mudariam agora</span><span><b>{previa.quedas}</b> segurados por queda</span><span><b>{previa.zeros}</b> segurados por zeros</span></> : 'Valores fora do limite'}</p>
      <h3>Simulador do canal</h3>
      <div className="ajustes">
        <Campo rotulo="Falhas (%)">{(id) => <input id={id} inputMode="numeric" value={falha} onChange={(e) => setFalha(e.target.value)} />}</Campo>
        <Campo rotulo="Chamadas por rajada">{(id) => <input id={id} inputMode="numeric" value={rajada} onChange={(e) => setRajada(e.target.value)} />}</Campo>
        <label className="marcar"><input type="checkbox" checked={fora} onChange={() => setFora(!fora)} />Fora do ar</label>
      </div>
    </Dialogo>
  )
}
