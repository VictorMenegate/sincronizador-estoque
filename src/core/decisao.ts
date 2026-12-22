/** Decide o que publicar em um canal e por que não publicar. Puro: relógio e leituras chegam prontos. */
export type Modo = 'desligado' | 'simulacao' | 'ativo'
export interface Freios {
  /** Leitura do estoque mais velha que isto não serve de base. */
  fonteVelhaMin: number
  /** Queda, em % do que está no canal, que pede liberação. */
  quedaPct: number
  /** Abaixo desta quantidade no canal a queda não é julgada: de 3 para 1 é venda, não erro. */
  quedaMinimo: number
  /** Parcela dos anúncios com saldo que pode zerar no mesmo ciclo. */
  zerosPct: number
  /** Até esta quantidade de zeros o ciclo nunca é suspeito. */
  zerosMinimo: number
}
export interface Pausa { motivo: string; ate: number | null }
export interface CanalDecisao { modo: Modo; pausa: Pausa | null; freios: Freios }
export interface ItemDecisao {
  id: number
  esperado: number
  /** O que o canal diz ter agora; null quando não se conseguiu ler. */
  noCanal: number | null
  /** Último valor nosso confirmado no canal; null se nunca houve. */
  publicado: number | null
  fonteLidaEm: number | null
  /** Queda autorizada por uma pessoa, até este valor. */
  piso: number | null
}
export type Motivo =
  | 'canal_desligado' | 'canal_pausado' | 'sem_leitura' | 'fonte_velha' | 'fonte_futura' | 'muitos_zeros' | 'queda_brusca'
export type Decisao =
  | { acao: 'publicar' | 'simular' | 'manter'; motivo: null }
  | { acao: 'segurar'; motivo: Motivo }

const MIN = 60_000
/** Diferença de relógio aceita entre a fonte e este servidor. */
const FOLGA_RELOGIO = 2 * MIN

export const pausado = (p: Pausa | null, agora: number) => p !== null && (p.ate === null || p.ate > agora)

const segurar = (motivo: Motivo): Decisao => ({ acao: 'segurar', motivo })
/**
 * Os freios desconfiam do nosso estoque, não do canal. Se alguém inflou o anúncio por fora, a queda se mede
 * do que nós deixamos lá: senão o freio protegeria justo o número errado.
 */
const partida = (i: ItemDecisao) => Math.min(i.noCanal!, i.publicado ?? Infinity)
const autorizado = (i: ItemDecisao) => i.piso !== null && i.esperado >= i.piso

function motivoDaFonte(lidaEm: number | null, freios: Freios, agora: number): Motivo | null {
  if (lidaEm === null || agora - lidaEm > freios.fonteVelhaMin * MIN) return 'fonte_velha'
  return lidaEm - agora > FOLGA_RELOGIO ? 'fonte_futura' : null
}

function quedaBrusca(de: number, esperado: number, f: Freios) {
  return de >= f.quedaMinimo && esperado < de && (de - esperado) * 100 >= f.quedaPct * de
}

/** Devolve uma decisão por item, na mesma ordem. */
export function decidir(canal: CanalDecisao, itens: ItemDecisao[], agora: number): Decisao[] {
  if (canal.modo === 'desligado') return itens.map(() => segurar('canal_desligado'))
  if (pausado(canal.pausa, agora)) return itens.map(() => segurar('canal_pausado'))

  const avaliados = itens.map((i) => ({
    i, trava: i.noCanal === null ? 'sem_leitura' as const : motivoDaFonte(i.fonteLidaEm, canal.freios, agora),
  }))
  // Só entra na conta quem tem leitura boa. Zero já autorizado não é mais sinal de erro.
  const comSaldo = avaliados.filter((a) => !a.trava && partida(a.i) > 0)
  const zeros = comSaldo.filter((a) => a.i.esperado === 0 && !autorizado(a.i)).length
  const zerosDemais = zeros > canal.freios.zerosMinimo && zeros * 100 > canal.freios.zerosPct * comSaldo.length

  return avaliados.map(({ i, trava }): Decisao => {
    if (trava) return segurar(trava)
    const atual = i.noCanal!
    if (atual === i.esperado) return { acao: 'manter', motivo: null }
    if (!autorizado(i)) {
      if (zerosDemais && i.esperado === 0 && partida(i) > 0) return segurar('muitos_zeros')
      if (quedaBrusca(partida(i), i.esperado, canal.freios)) return segurar('queda_brusca')
    }
    return { acao: canal.modo === 'ativo' ? 'publicar' : 'simular', motivo: null }
  })
}

/** Com limite de chamadas, primeiro o que evita vender o que não existe: zeros, quedas e só depois altas. */
export function ordenarEnvio<T extends { noCanal: number; esperado: number }>(itens: T[]): T[] {
  const grupo = (i: T) => (i.esperado === 0 ? 0 : i.esperado < i.noCanal ? 1 : 2)
  return [...itens].sort((a, b) => grupo(a) - grupo(b) || Math.abs(b.noCanal - b.esperado) - Math.abs(a.noCanal - a.esperado))
}

export type Resultado = 'publicado' | 'simulado' | 'igual' | 'segurado' | 'falhou' | 'adiado'
export type Causa = Motivo | 'simulacao' | 'falha_envio' | 'adiado' | 'mudou_no_canal' | 'aguardando'

/** Por que o canal mostra um número diferente do esperado; null se não há divergência. */
export function causaDaDivergencia(p: {
  noCanal: number | null; publicado: number | null; esperado: number; decisao: Decisao; ultimo: Resultado | null
}): Causa | null {
  if (p.noCanal === null || p.noCanal === p.esperado) return null
  if (p.decisao.acao === 'segurar') return p.decisao.motivo
  if (p.decisao.acao === 'simular') return 'simulacao'
  if (p.ultimo === 'falhou') return 'falha_envio'
  if (p.ultimo === 'adiado') return 'adiado'
  return p.publicado !== null && p.publicado !== p.noCanal ? 'mudou_no_canal' : 'aguardando'
}

export function cicloDevido(cfg: { automatico: boolean; intervaloMin: number }, ultimoInicio: number | null, agora: number) {
  return cfg.automatico && (ultimoInicio === null || agora - ultimoInicio >= cfg.intervaloMin * MIN)
}
