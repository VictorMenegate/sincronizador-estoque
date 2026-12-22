/** Quanto existe para vender. Produto simples tem saldo próprio; kit só existe nos componentes. */
export interface Componente { id: number; quantidade: number }
export interface Produto {
  id: number
  tipo: 'simples' | 'kit'
  fisico: number
  seguranca: number
  /** Última leitura da fonte, em ms. Kit não tem: herda a mais antiga dos componentes. */
  lidoEm: number | null
  componentes: Componente[]
}
export interface Reserva { produtoId: number; quantidade: number }
export interface Saldo {
  /** No kit, quantos daria para montar com o físico dos componentes. */
  fisico: number
  reservado: number
  /** Físico menos reservado, nunca negativo. */
  livre: number
  /** Livre menos a reserva de segurança. É o ponto de partida de todo canal. */
  vendavel: number
  /** Unidades prometidas além do que existe. */
  falta: number
  lidoEm: number | null
  /** Componente que limita o kit. */
  limitante: number | null
}

/** Abre reservas de kit nos componentes e soma por produto simples. */
export function reservadoPorProduto(produtos: Produto[], reservas: Reserva[]): Map<number, number> {
  const porId = new Map(produtos.map((p) => [p.id, p]))
  const total = new Map<number, number>()
  const somar = (id: number, n: number) => total.set(id, (total.get(id) ?? 0) + n)
  for (const r of reservas) {
    const p = porId.get(r.produtoId)
    if (!p) continue
    if (p.tipo === 'simples') somar(p.id, r.quantidade)
    else for (const c of p.componentes) somar(c.id, c.quantidade * r.quantidade)
  }
  return total
}

export function calcularSaldos(produtos: Produto[], reservas: Reserva[]): Map<number, Saldo> {
  const reservado = reservadoPorProduto(produtos, reservas)
  const saldos = new Map<number, Saldo>()
  for (const p of produtos) {
    if (p.tipo !== 'simples') continue
    const r = reservado.get(p.id) ?? 0
    const livre = Math.max(0, p.fisico - r)
    saldos.set(p.id, {
      fisico: p.fisico, reservado: r, livre, vendavel: Math.max(0, livre - p.seguranca),
      falta: Math.max(0, r - p.fisico), lidoEm: p.lidoEm, limitante: null,
    })
  }
  for (const p of produtos) if (p.tipo === 'kit') saldos.set(p.id, saldoDoKit(p, saldos))
  return saldos
}

function saldoDoKit(kit: Produto, saldos: Map<number, Saldo>): Saldo {
  const vazio: Saldo = { fisico: 0, reservado: 0, livre: 0, vendavel: 0, falta: 0, lidoEm: null, limitante: null }
  if (!kit.componentes.length) return vazio
  let fisico = Infinity, livre = Infinity, vendavel = Infinity, limitante: number | null = null
  let lidoEm: number | null = Infinity
  for (const c of kit.componentes) {
    const s = saldos.get(c.id)
    if (!s) return { ...vazio, limitante: c.id }
    fisico = Math.min(fisico, Math.floor(s.fisico / c.quantidade))
    livre = Math.min(livre, Math.floor(s.livre / c.quantidade))
    // A segurança do componente vale também dentro do kit, senão o kit venderia a unidade guardada.
    const monta = Math.floor(s.vendavel / c.quantidade)
    if (monta < vendavel) { vendavel = monta; limitante = c.id }
    lidoEm = lidoEm === null || s.lidoEm === null ? null : Math.min(lidoEm, s.lidoEm)
  }
  return { fisico, reservado: fisico - livre, livre, vendavel: Math.max(0, vendavel - kit.seguranca), falta: 0, lidoEm, limitante }
}

export interface RegraCanal { seguranca: number; fatiaPct: number; teto: number | null }
export interface Passo { rotulo: string; efeito: number; saldo: number }

/** Quantidade que o canal deveria mostrar, com a conta aberta passo a passo. */
export function esperadoNoCanal(vendavel: number, r: RegraCanal): { valor: number; passos: Passo[] } {
  const passos: Passo[] = []
  let saldo = vendavel
  const ir = (rotulo: string, novo: number) => { passos.push({ rotulo, efeito: novo - saldo, saldo: novo }); saldo = novo }
  if (r.seguranca > 0) ir('Segurança do canal', Math.max(0, saldo - r.seguranca))
  // Para baixo: arredondar a fatia para cima criaria unidade que não existe.
  if (r.fatiaPct !== 100) ir(`Fatia de ${r.fatiaPct}%`, Math.floor((saldo * r.fatiaPct) / 100))
  if (r.teto !== null && saldo > r.teto) ir(`Teto de ${r.teto}`, r.teto)
  return { valor: saldo, passos }
}
