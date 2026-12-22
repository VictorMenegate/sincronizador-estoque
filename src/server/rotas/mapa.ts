import type { Hono } from 'hono'
import { z } from 'zod'
import { causaDaDivergencia, pausado, type Causa, type Decisao, type Modo, type Resultado } from '../../core/decisao.ts'
import type { Passo, Saldo } from '../../core/disponivel.ts'
import { emAndamento, lerConfig, type Meios } from '../ciclo.ts'
import type { Db } from '../db.ts'
import { ErroDeRegra } from '../erros.ts'
import { acharCanal, acharProduto, carregarEstoque, iso, listarCanais, listarCiclos, planejar, type Canal, type ItemPlano, type ResumoCiclo } from '../repo.ts'
import { idZ, pctZ, qtdZ } from './comum.ts'

export interface Celula { canalId: number; noCanal: number | null; esperado: number; causa: Causa | null; segurado: boolean; liberado: boolean }
export interface CanalDoMapa { id: number; nome: string; modo: Modo; pausado: boolean; pausaMotivo: string | null }
export interface Mapa {
  canais: CanalDoMapa[]
  linhas: { id: number; sku: string; nome: string; tipo: 'simples' | 'kit'; vendavel: number; celulas: Celula[] }[]
  ciclos: ResumoCiclo[]; rodando: boolean; automatico: boolean; intervaloMin: number
}
export interface Divergencia {
  canalId: number; canal: string; produtoId: number; sku: string; nome: string; noCanal: number; esperado: number
  causa: Causa; desde: string | null; liberavel: boolean
}
export interface HistoricoCelula { cicloId: number; em: string; antes: number | null; esperado: number; resultado: Resultado; motivo: Causa | null; tentativas: number; erro: string | null }
export interface DetalheCelula {
  canal: CanalDoMapa & { fatiaPct: number }
  produto: { id: number; sku: string; nome: string; tipo: 'simples' | 'kit'; seguranca: number; limitante: string | null }
  saldo: Saldo
  anuncio: null | {
    noCanal: number | null; publicado: number | null; esperado: number; passos: Passo[]; decisao: Decisao; causa: Causa | null
    fatiaPct: number | null; teto: number | null; piso: number | null; liberavel: boolean
  }
  historico: HistoricoCelula[]
}

const doMapa = (c: Canal, agora: number): CanalDoMapa => {
  const p = pausado(c.pausa, agora)
  return { id: c.id, nome: c.nome, modo: c.modo, pausado: p, pausaMotivo: p ? c.pausa!.motivo : null }
}

/** Resultado do último ciclo de cada anúncio, para explicar falha e adiamento. */
function ultimosResultados(db: Db) {
  return new Map(db.all<{ canal: number; produto: number; resultado: Resultado }>(
    `SELECT canal_id AS canal, produto_id AS produto, resultado FROM ciclo_item
     WHERE ciclo_id = (SELECT MAX(id) FROM ciclo WHERE tipo = 'publicacao' AND estado <> 'rodando')`,
  ).map((l) => [`${l.canal}:${l.produto}`, l.resultado]))
}

const FREIO_DE_VALOR = new Set(['muitos_zeros', 'queda_brusca'])
const liberavel = (i: ItemPlano) => i.decisao.acao === 'segurar' && FREIO_DE_VALOR.has(i.decisao.motivo)

export function rotasMapa(app: Hono, db: Db, m: Meios) {
  const quadro = () => {
    const agora = m.agora()
    const estoque = carregarEstoque(db, agora, true)
    const ultimos = ultimosResultados(db)
    const canais = listarCanais(db).map((canal) => ({
      canal,
      itens: planejar(db, canal, estoque, agora).map((i) => ({
        ...i, causa: causaDaDivergencia({ ...i, ultimo: ultimos.get(`${canal.id}:${i.produtoId}`) ?? null }),
      })),
    }))
    return { agora, estoque, canais }
  }

  app.get('/api/mapa', (c) => {
    const { agora, estoque, canais } = quadro()
    const celulas = new Map<number, Celula[]>()
    for (const { canal, itens } of canais) for (const i of itens) {
      const cel: Celula = { canalId: canal.id, noCanal: i.noCanal, esperado: i.esperado, causa: i.causa, segurado: i.decisao.acao === 'segurar', liberado: i.piso !== null }
      celulas.set(i.produtoId, [...(celulas.get(i.produtoId) ?? []), cel])
    }
    const mapa: Mapa = {
      canais: canais.map(({ canal }) => doMapa(canal, agora)),
      linhas: estoque.produtos.map((p) => ({ id: p.id, sku: p.sku, nome: p.nome, tipo: p.tipo, vendavel: estoque.saldos.get(p.id)!.vendavel, celulas: celulas.get(p.id) ?? [] })),
      ciclos: listarCiclos(db, { limite: 16, tipo: 'publicacao' }).reverse(), rodando: emAndamento(db, agora), ...lerConfig(db),
    }
    return c.json(mapa)
  })

  app.get('/api/divergencias', (c) => {
    const { estoque, canais } = quadro()
    const produto = new Map(estoque.produtos.map((p) => [p.id, p]))
    const lista: Divergencia[] = canais.flatMap(({ canal, itens }) => canal.modo === 'desligado' ? [] : itens.flatMap((i) => {
      if (!i.causa) return []
      const p = produto.get(i.produtoId)!
      return [{ canalId: canal.id, canal: canal.nome, produtoId: p.id, sku: p.sku, nome: p.nome, noCanal: i.noCanal!, esperado: i.esperado, causa: i.causa, desde: i.divergenteDesde, liberavel: liberavel(i) }]
    }))
    // Anunciar a mais vem primeiro: é o que vira pedido sem estoque.
    return c.json(lista.sort((a, b) => (b.noCanal - b.esperado) - (a.noCanal - a.esperado)))
  })

  const par = (c: { req: { param(): Record<string, string> } }) => {
    const { canal, produto } = z.object({ canal: idZ, produto: idZ }).parse(c.req.param())
    return { canal: acharCanal(db, canal), produto: acharProduto(db, produto) }
  }
  const exigirAnuncio = (canalId: number, produtoId: number) => {
    if (!db.get('SELECT 1 FROM anuncio WHERE canal_id = ? AND produto_id = ?', canalId, produtoId)) throw new ErroDeRegra('Produto sem anúncio neste canal', 404)
  }

  app.get('/api/celulas/:canal/:produto', (c) => {
    const { canal, produto } = par(c)
    const { agora, estoque, canais } = quadro()
    const item = canais.find((x) => x.canal.id === canal.id)!.itens.find((i) => i.produtoId === produto.id)
    const saldo = estoque.saldos.get(produto.id)!
    const corpo: DetalheCelula = {
      canal: { ...doMapa(canal, agora), fatiaPct: canal.fatiaPct },
      produto: {
        id: produto.id, sku: produto.sku, nome: produto.nome, tipo: produto.tipo, seguranca: produto.seguranca,
        limitante: estoque.produtos.find((p) => p.id === saldo.limitante)?.nome ?? null,
      },
      saldo,
      anuncio: item ? {
        noCanal: item.noCanal, publicado: item.publicado, esperado: item.esperado, passos: item.passos, decisao: item.decisao, causa: item.causa,
        fatiaPct: item.fatiaPct, teto: item.teto, piso: item.piso, liberavel: liberavel(item),
      } : null,
      historico: db.all<HistoricoCelula>(
        `SELECT i.ciclo_id AS cicloId, c.inicio AS em, i.antes, i.esperado, i.resultado, i.motivo, i.tentativas, i.erro
         FROM ciclo_item i JOIN ciclo c ON c.id = i.ciclo_id WHERE i.canal_id = ? AND i.produto_id = ? ORDER BY i.ciclo_id DESC LIMIT 8`, canal.id, produto.id),
    }
    return c.json(corpo)
  })

  app.put('/api/celulas/:canal/:produto/regra', async (c) => {
    const { canal, produto } = par(c)
    const { fatiaPct, teto } = z.object({ fatiaPct: pctZ.nullable(), teto: qtdZ.nullable() }).parse(await c.req.json())
    exigirAnuncio(canal.id, produto.id)
    db.run('UPDATE anuncio SET fatia_pct = ?, teto = ? WHERE canal_id = ? AND produto_id = ?', fatiaPct, teto, canal.id, produto.id)
    return c.body(null, 204)
  })

  app.post('/api/celulas/:canal/:produto/anuncio', (c) => {
    const { canal, produto } = par(c)
    if (db.get('SELECT 1 FROM anuncio WHERE canal_id = ? AND produto_id = ?', canal.id, produto.id)) throw new ErroDeRegra('Produto já anunciado neste canal', 409)
    db.tx(() => {
      db.run('INSERT INTO anuncio (canal_id, produto_id, lido, lido_em) VALUES (?, ?, 0, ?)', canal.id, produto.id, iso(m.agora()))
      db.run('INSERT INTO remoto (canal_id, produto_id, quantidade) VALUES (?, ?, 0)', canal.id, produto.id)
    })
    return c.body(null, 204)
  })

  /** Só do simulador: finge que alguém editou o anúncio direto no painel do canal. */
  app.put('/api/celulas/:canal/:produto/remoto', async (c) => {
    const { canal, produto } = par(c)
    const { quantidade } = z.object({ quantidade: qtdZ }).parse(await c.req.json())
    exigirAnuncio(canal.id, produto.id)
    db.run('UPDATE remoto SET quantidade = ? WHERE canal_id = ? AND produto_id = ?', quantidade, canal.id, produto.id)
    return c.body(null, 204)
  })

  app.post('/api/liberacoes', async (c) => {
    const { itens } = z.object({ itens: z.array(z.object({ canalId: idZ, produtoId: idZ, esperado: qtdZ })).min(1).max(500) }).parse(await c.req.json())
    const { agora, canais } = quadro()
    db.tx(() => {
      for (const l of itens) {
        const i = canais.find((x) => x.canal.id === l.canalId)?.itens.find((x) => x.produtoId === l.produtoId)
        if (!i) throw new ErroDeRegra('Produto sem anúncio neste canal', 404)
        if (i.esperado !== l.esperado) throw new ErroDeRegra(`O esperado de ${i.sku} mudou para ${i.esperado}. Confira de novo.`, 409)
        if (!liberavel(i)) throw new ErroDeRegra(`${i.sku} não está segurado por queda nem por zeros`, 409)
        db.run(`INSERT INTO liberacao (canal_id, produto_id, piso, criada_em, expira_em) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (canal_id, produto_id) DO UPDATE SET piso = excluded.piso, criada_em = excluded.criada_em, expira_em = excluded.expira_em`,
        l.canalId, l.produtoId, l.esperado, iso(agora), iso(agora + 24 * 3_600_000))
      }
    })
    return c.json({ liberados: itens.length })
  })

  /** Quantos anúncios cada freio seguraria com estes limites, sem gravar nada. */
  app.post('/api/canais/:id/previa', async (c) => {
    const canal = acharCanal(db, idZ.parse(c.req.param('id')))
    const p = z.object({ seguranca: qtdZ, fatiaPct: pctZ, quedaPct: pctZ.min(1), quedaMinimo: qtdZ.min(1), zerosPct: pctZ, zerosMinimo: qtdZ }).parse(await c.req.json())
    const agora = m.agora()
    const proposto: Canal = { ...canal, modo: canal.modo === 'desligado' ? 'simulacao' : canal.modo, pausa: null, seguranca: p.seguranca, fatiaPct: p.fatiaPct, freios: { ...canal.freios, ...p } }
    const plano = planejar(db, proposto, carregarEstoque(db, agora, true), agora)
    return c.json({
      mudam: plano.filter((i) => i.decisao.acao === 'publicar' || i.decisao.acao === 'simular').length,
      quedas: plano.filter((i) => i.decisao.motivo === 'queda_brusca').length,
      zeros: plano.filter((i) => i.decisao.motivo === 'muitos_zeros').length,
    })
  })
}
