import { calcularSaldos, esperadoNoCanal, type Passo, type Produto, type Saldo } from '../core/disponivel.ts'
import { decidir, type Decisao, type Freios, type Modo, type Pausa, type Resultado } from '../core/decisao.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'

export const iso = (ms: number) => new Date(ms).toISOString()
const ms = (t: string | null) => (t === null ? null : Date.parse(t))

export interface Canal {
  id: number; nome: string; modo: Modo; pausa: Pausa | null; seguranca: number; fatiaPct: number
  freios: Freios; chamadasMax: number
  simulador: { falhaPct: number; rajada: number; fora: boolean }
}
interface LinhaCanal {
  id: number; nome: string; modo: Modo; pausa_motivo: string | null; pausa_ate: string | null; seguranca: number; fatia_pct: number
  fonte_velha_min: number; queda_pct: number; queda_minimo: number; zeros_pct: number; zeros_minimo: number; chamadas_max: number
  sim_falha_pct: number; sim_rajada: number; sim_fora: number
}
const paraCanal = (l: LinhaCanal): Canal => ({
  id: l.id, nome: l.nome, modo: l.modo, seguranca: l.seguranca, fatiaPct: l.fatia_pct, chamadasMax: l.chamadas_max,
  pausa: l.pausa_motivo === null ? null : { motivo: l.pausa_motivo, ate: ms(l.pausa_ate) },
  freios: {
    fonteVelhaMin: l.fonte_velha_min, quedaPct: l.queda_pct, quedaMinimo: l.queda_minimo,
    zerosPct: l.zeros_pct, zerosMinimo: l.zeros_minimo,
  },
  simulador: { falhaPct: l.sim_falha_pct, rajada: l.sim_rajada, fora: l.sim_fora === 1 },
})
export const listarCanais = (db: Db) => db.all<LinhaCanal>('SELECT * FROM canal ORDER BY id').map(paraCanal)
export function acharCanal(db: Db, id: number): Canal {
  const l = db.get<LinhaCanal>('SELECT * FROM canal WHERE id = ?', id)
  if (!l) throw new ErroDeRegra('Canal não encontrado', 404)
  return paraCanal(l)
}

export interface ProdutoLinha extends Produto { sku: string; nome: string; fonteId: number | null; fonteParada: boolean }

export function listarProdutos(db: Db): ProdutoLinha[] {
  const itens = new Map<number, { id: number; quantidade: number }[]>()
  for (const i of db.all<{ kit: number; id: number; quantidade: number }>(
    'SELECT kit_id AS kit, componente_id AS id, quantidade FROM kit_item ORDER BY kit_id, componente_id')) {
    itens.set(i.kit, [...(itens.get(i.kit) ?? []), { id: i.id, quantidade: i.quantidade }])
  }
  return db.all<{ id: number; sku: string; nome: string; tipo: 'simples' | 'kit'; fisico: number; seguranca: number; lido: string | null; fonte: number | null; parada: number | null }>(
    `SELECT p.id, p.sku, p.nome, p.tipo, p.fisico, p.seguranca, p.lido_em AS lido, p.fonte_id AS fonte, f.parada
     FROM produto p LEFT JOIN fonte f ON f.id = p.fonte_id ORDER BY p.tipo DESC, p.sku`,
  ).map((p) => ({
    id: p.id, sku: p.sku, nome: p.nome, tipo: p.tipo, fisico: p.fisico, seguranca: p.seguranca, lidoEm: ms(p.lido),
    fonteId: p.fonte, fonteParada: p.parada === 1, componentes: itens.get(p.id) ?? [],
  }))
}
export function acharProduto(db: Db, id: number): ProdutoLinha {
  const p = listarProdutos(db).find((x) => x.id === id)
  if (!p) throw new ErroDeRegra('Produto não encontrado', 404)
  return p
}

export interface Estoque { produtos: ProdutoLinha[]; saldos: Map<number, Saldo> }

/**
 * `prever` responde "o que o próximo ciclo faria": ele começa lendo as fontes que estão de pé,
 * então só a fonte parada mantém a idade real.
 */
export function carregarEstoque(db: Db, agora: number, prever = false): Estoque {
  const produtos = listarProdutos(db)
  const reservas = db.all<{ produtoId: number; quantidade: number }>("SELECT produto_id AS produtoId, quantidade FROM reserva WHERE estado = 'aberta'")
  const vistos = prever ? produtos.map((p) => (p.tipo === 'simples' && !p.fonteParada ? { ...p, lidoEm: agora } : p)) : produtos
  return { produtos, saldos: calcularSaldos(vistos, reservas) }
}

export interface ItemPlano {
  produtoId: number; sku: string; esperado: number; passos: Passo[]
  noCanal: number | null; publicado: number | null; piso: number | null
  fatiaPct: number | null; teto: number | null; divergenteDesde: string | null; decisao: Decisao
}

/** O que fazer com cada anúncio do canal, dado o estoque e a última leitura. */
export function planejar(db: Db, canal: Canal, { produtos, saldos }: Estoque, agora: number): ItemPlano[] {
  const porId = new Map(produtos.map((p) => [p.id, p]))
  const itens = db.all<{ id: number; lido: number | null; publicado: number | null; fatia: number | null; teto: number | null; desde: string | null; piso: number | null }>(
    `SELECT a.produto_id AS id, a.lido, a.publicado, a.fatia_pct AS fatia, a.teto, a.divergente_desde AS desde, l.piso
     FROM anuncio a LEFT JOIN liberacao l ON l.canal_id = a.canal_id AND l.produto_id = a.produto_id AND l.expira_em > ?
     WHERE a.canal_id = ? ORDER BY a.produto_id`, iso(agora), canal.id,
  ).map((a) => {
    const saldo = saldos.get(a.id)!
    const { valor, passos } = esperadoNoCanal(saldo.vendavel, { seguranca: canal.seguranca, fatiaPct: a.fatia ?? canal.fatiaPct, teto: a.teto })
    return {
      produtoId: a.id, sku: porId.get(a.id)!.sku, esperado: valor, passos, noCanal: a.lido, publicado: a.publicado, piso: a.piso,
      fatiaPct: a.fatia, teto: a.teto, divergenteDesde: a.desde, fonteLidaEm: saldo.lidoEm,
    }
  })
  const decisoes = decidir(canal, itens.map((i) => ({ ...i, id: i.produtoId })), agora)
  return itens.map(({ fonteLidaEm: _, ...i }, n) => ({ ...i, decisao: decisoes[n]! }))
}

export interface ResumoCanal extends Record<Resultado, number> { canalId: number; modo: Modo; nota: string | null; chamadas: number; esperaMs: number; divergentes: number }
export interface ResumoCiclo {
  id: number; tipo: 'publicacao' | 'conferencia'; origem: 'manual' | 'automatico'
  estado: 'rodando' | 'concluido' | 'falhou' | 'interrompido'; inicio: string; fim: string | null; erro: string | null; canais: ResumoCanal[]
}

export function listarCiclos(db: Db, filtro: { limite: number; id?: number; tipo?: 'publicacao' }): ResumoCiclo[] {
  const ciclos = db.all<Omit<ResumoCiclo, 'canais'>>(
    `SELECT id, tipo, origem, estado, inicio, fim, erro FROM ciclo
     WHERE (?1 IS NULL OR id = ?1) AND (?2 IS NULL OR tipo = ?2) ORDER BY id DESC LIMIT ?3`,
    filtro.id ?? null, filtro.tipo ?? null, filtro.limite)
  if (!ciclos.length) return []
  const de = ciclos.at(-1)!.id, ate = ciclos[0]!.id
  const conta = new Map<string, number>()
  for (const c of db.all<{ ciclo: number; canal: number; resultado: Resultado; n: number }>(
    `SELECT ciclo_id AS ciclo, canal_id AS canal, resultado, COUNT(*) AS n FROM ciclo_item
     WHERE ciclo_id BETWEEN ? AND ? GROUP BY ciclo_id, canal_id, resultado`, de, ate)) conta.set(`${c.ciclo}:${c.canal}:${c.resultado}`, c.n)
  const canais = db.all<{ ciclo: number; canalId: number; modo: Modo; nota: string | null; chamadas: number; esperaMs: number; divergentes: number }>(
    `SELECT ciclo_id AS ciclo, canal_id AS canalId, modo, nota, chamadas, espera_ms AS esperaMs, divergentes
     FROM ciclo_canal WHERE ciclo_id BETWEEN ? AND ? ORDER BY canal_id`, de, ate)
  return ciclos.map((c) => ({
    ...c,
    canais: canais.filter((x) => x.ciclo === c.id).map(({ ciclo, ...x }) => {
      const n = (r: Resultado) => conta.get(`${ciclo}:${x.canalId}:${r}`) ?? 0
      return { ...x, publicado: n('publicado'), simulado: n('simulado'), igual: n('igual'), segurado: n('segurado'), falhou: n('falhou'), adiado: n('adiado') }
    }),
  }))
}
