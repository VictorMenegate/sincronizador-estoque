import { useId, useState } from 'react'

export interface Serie { nome: string; valores: (number | null)[]; cor?: string; tracejada?: boolean }
const L = 720
const PE = 24
/** Linhas com leitura por coluna. Valor null abre um vão na linha. */
export function Linhas(p: { rotulos: string[]; series: Serie[]; formato: (n: number) => string; altura?: number; area?: boolean }) {
  const [i, setI] = useState<number | null>(null)
  const id = useId()
  const A = p.altura ?? 220
  const todos = p.series.flatMap((s) => s.valores).filter((v): v is number => v !== null)
  const max = Math.max(1, ...todos) * 1.08
  const min = Math.min(0, ...todos)
  const x = (n: number) => 8 + (n * (L - 16)) / Math.max(1, p.rotulos.length - 1)
  const y = (v: number) => 8 + (A - PE - 8) * (1 - (v - min) / (max - min))
  const cor = (s: Serie, n: number) => s.cor ?? `var(--serie-${(n % 5) + 1})`
  const caminho = (vs: (number | null)[]) => {
    let solto = true
    return vs.map((v, n) => { if (v === null) { solto = true; return '' } const c = `${solto ? 'M' : 'L'}${x(n)},${y(v)}`; solto = false; return c }).join('')
  }
  const passo = Math.max(1, Math.ceil(p.rotulos.length / 7))
  return (
    <figure className="grafico">
      <figcaption>{p.series.map((s, n) => { const v = i === null ? null : s.valores[i]; return <span key={s.nome}><i style={{ background: cor(s, n) }} />{s.nome}{v !== null && v !== undefined && <b>{p.formato(v)}</b>}</span> })}{i !== null && <em>{p.rotulos[i]}</em>}</figcaption>
      <svg viewBox={`0 0 ${L} ${A}`} role="img" aria-label={p.series.map((s) => s.nome).join(' e ')} onPointerLeave={() => setI(null)}
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const n = Math.round((((e.clientX - r.left) / r.width) * L - 8) / ((L - 16) / Math.max(1, p.rotulos.length - 1))); setI(Math.max(0, Math.min(p.rotulos.length - 1, n))) }}>
        {[0, 0.5, 1].map((f) => { const v = min + (max - min) * f; return <g key={f}><line className="grade" x1="0" x2={L} y1={y(v)} y2={y(v)} />{f > 0 && <text x="2" y={y(v) + 12}>{p.formato(v)}</text>}</g> })}
        {p.area && p.series[0] && p.series[0].valores.every((v) => v !== null) && <><defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor={cor(p.series[0], 0)} stopOpacity=".2" /><stop offset="1" stopColor={cor(p.series[0], 0)} stopOpacity="0" /></linearGradient></defs><path fill={`url(#${id})`} d={`${caminho(p.series[0].valores)}L${x(p.rotulos.length - 1)},${y(min)}L${x(0)},${y(min)}Z`} /></>}
        {p.series.map((s, n) => <path key={s.nome} className="linha" stroke={cor(s, n)} strokeDasharray={s.tracejada ? '5 5' : undefined} d={caminho(s.valores)} />)}
        {i !== null && <><line className="mira" x1={x(i)} x2={x(i)} y1="8" y2={A - PE} />{p.series.map((s, n) => { const v = s.valores[i]; return v === null || v === undefined ? null : <circle key={s.nome} cx={x(i)} cy={y(v)} r="4" fill={cor(s, n)} /> })}</>}
        {p.rotulos.map((r, n) => n % passo === 0 && <text key={n} x={x(n)} y={A - 6} textAnchor={n === 0 ? 'start' : n === p.rotulos.length - 1 || n > p.rotulos.length - passo / 2 ? 'end' : 'middle'}>{r}</text>)}
      </svg>
    </figure>
  )
}
/** Barras horizontais rotuladas, boas para ranking. */
export function Barras(p: { itens: { rotulo: string; valor: number; nota?: string; cor?: string }[]; formato: (n: number) => string }) {
  const max = Math.max(1, ...p.itens.map((i) => Math.abs(i.valor)))
  return <ul className="barras">{p.itens.map((i) => <li key={i.rotulo}><span title={i.rotulo}>{i.rotulo}</span><div><i style={{ width: `${(Math.abs(i.valor) / max) * 100}%`, background: i.valor < 0 ? 'var(--ruim)' : i.cor }} /></div><b>{p.formato(i.valor)}{i.nota && <small>{i.nota}</small>}</b></li>)}</ul>
}
