import type { Hono } from 'hono'
import { z } from 'zod'
import type { Saldo } from '../../core/disponivel.ts'
import type { Meios } from '../ciclo.ts'
import type { Db } from '../db.ts'
import { ErroDeRegra } from '../erros.ts'
import { encerrarReserva, mover, reservar } from '../estoque.ts'
import { acharCanal, acharProduto, carregarEstoque, iso, type ProdutoLinha } from '../repo.ts'
import { idZ, qtdZ } from './comum.ts'

export interface Fonte { id: number; nome: string; parada: boolean; lidaEm: string | null; produtos: number }
export type ItemEstoque = ProdutoLinha & { saldo: Saldo }
export interface TelaEstoque { produtos: ItemEstoque[]; fontes: Fonte[] }
export interface Movimento { id: number; delta: number; saldo: number; motivo: string; em: string }
export interface ReservaLinha {
  id: number; produtoId: number; sku: string; nome: string; quantidade: number; pedido: string; canal: string | null
  estado: 'aberta' | 'baixada' | 'cancelada'; criadaEm: string; encerradaEm: string | null
}

const componentesZ = z.array(z.object({ id: idZ, quantidade: qtdZ.min(1).max(999) })).min(1).max(20)
  .refine((l) => new Set(l.map((x) => x.id)).size === l.length, 'Componente repetido')
const baseZ = { nome: z.string().trim().min(2).max(80), seguranca: qtdZ }
const novoZ = z.discriminatedUnion('tipo', [
  z.object({ ...baseZ, tipo: z.literal('simples'), sku: z.string(), fonteId: idZ, fisico: qtdZ }),
  z.object({ ...baseZ, tipo: z.literal('kit'), sku: z.string(), componentes: componentesZ }),
])
const skuZ = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,29}$/, 'Use letras, números e hífen')

export function rotasEstoque(app: Hono, db: Db, m: Meios) {
  const gravarKit = (kit: number, itens: z.infer<typeof componentesZ>) => {
    db.run('DELETE FROM kit_item WHERE kit_id = ?', kit)
    for (const i of itens) {
      if (acharProduto(db, i.id).tipo !== 'simples') throw new ErroDeRegra('Kit não pode conter outro kit')
      db.run('INSERT INTO kit_item (kit_id, componente_id, quantidade) VALUES (?, ?, ?)', kit, i.id, i.quantidade)
    }
  }

  app.get('/api/estoque', (c) => {
    const { produtos, saldos } = carregarEstoque(db, m.agora())
    const corpo: TelaEstoque = {
      produtos: produtos.map((p) => ({ ...p, saldo: saldos.get(p.id)! })),
      fontes: db.all<Omit<Fonte, 'parada'> & { parada: number }>(
        'SELECT f.id, f.nome, f.parada, f.lida_em AS lidaEm, COUNT(p.id) AS produtos FROM fonte f LEFT JOIN produto p ON p.fonte_id = f.id GROUP BY f.id ORDER BY f.id',
      ).map((f) => ({ ...f, parada: f.parada === 1 })),
    }
    return c.json(corpo)
  })

  app.post('/api/produtos', async (c) => {
    const corpo = novoZ.parse(await c.req.json())
    const sku = skuZ.parse(corpo.sku)
    const id = db.tx(() => {
      if (db.get('SELECT 1 FROM produto WHERE sku = ?', sku)) throw new ErroDeRegra(`SKU ${sku} já existe`, 409)
      if (corpo.tipo === 'kit') {
        const novo = db.run("INSERT INTO produto (sku, nome, tipo, seguranca) VALUES (?, ?, 'kit', ?)", sku, corpo.nome, corpo.seguranca).id
        gravarKit(novo, corpo.componentes)
        return novo
      }
      if (!db.get('SELECT 1 FROM fonte WHERE id = ?', corpo.fonteId)) throw new ErroDeRegra('Fonte não encontrada', 404)
      const novo = db.run("INSERT INTO produto (sku, nome, tipo, fonte_id, seguranca) VALUES (?, ?, 'simples', ?, ?)", sku, corpo.nome, corpo.fonteId, corpo.seguranca).id
      mover(db, novo, corpo.fisico, 'Saldo inicial', m.agora(), true)
      return novo
    })
    return c.json({ id }, 201)
  })

  app.put('/api/produtos/:id', async (c) => {
    const p = acharProduto(db, idZ.parse(c.req.param('id')))
    const corpo = z.object({ ...baseZ, componentes: componentesZ.optional() }).parse(await c.req.json())
    if (p.tipo === 'simples' && corpo.componentes) throw new ErroDeRegra('Produto simples não tem componentes')
    if (corpo.componentes && db.get("SELECT 1 FROM reserva WHERE produto_id = ? AND estado = 'aberta'", p.id)
      && JSON.stringify([...corpo.componentes].sort((a, b) => a.id - b.id)) !== JSON.stringify(p.componentes)) {
      throw new ErroDeRegra('Kit com reserva aberta não pode mudar de composição', 409)
    }
    db.tx(() => {
      db.run('UPDATE produto SET nome = ?, seguranca = ? WHERE id = ?', corpo.nome, corpo.seguranca, p.id)
      if (corpo.componentes) gravarKit(p.id, corpo.componentes)
    })
    return c.body(null, 204)
  })

  app.get('/api/produtos/:id/movimentos', (c) => c.json(db.all<Movimento>(
    'SELECT id, delta, saldo, motivo, em FROM movimento WHERE produto_id = ? ORDER BY id DESC LIMIT 12', acharProduto(db, idZ.parse(c.req.param('id'))).id)))

  /** Contagem: informa o total novo e o que estava na tela, para não apagar uma saída que entrou no meio. */
  app.post('/api/produtos/:id/contagem', async (c) => {
    const p = acharProduto(db, idZ.parse(c.req.param('id')))
    const corpo = z.object({ fisico: qtdZ, visto: qtdZ, motivo: z.string().trim().min(1).max(80) }).parse(await c.req.json())
    if (p.tipo === 'kit') throw new ErroDeRegra('Kit não tem saldo próprio')
    if (p.fisico !== corpo.visto) throw new ErroDeRegra(`O saldo mudou para ${p.fisico} enquanto você contava`, 409)
    mover(db, p.id, corpo.fisico - p.fisico, corpo.motivo, m.agora(), true)
    return c.body(null, 204)
  })

  app.patch('/api/fontes/:id', async (c) => {
    const id = idZ.parse(c.req.param('id'))
    const { parada } = z.object({ parada: z.boolean() }).parse(await c.req.json())
    if (!db.run('UPDATE fonte SET parada = ? WHERE id = ?', parada ? 1 : 0, id).mudou) throw new ErroDeRegra('Fonte não encontrada', 404)
    return c.body(null, 204)
  })

  app.get('/api/reservas', (c) => c.json(db.all<ReservaLinha>(
    `SELECT r.id, r.produto_id AS produtoId, p.sku, p.nome, r.quantidade, r.pedido, c.nome AS canal, r.estado, r.criada_em AS criadaEm, r.encerrada_em AS encerradaEm
     FROM reserva r JOIN produto p ON p.id = r.produto_id LEFT JOIN canal c ON c.id = r.canal_id
     ORDER BY r.estado = 'aberta' DESC, r.id DESC LIMIT 100`)))
  app.post('/api/reservas', async (c) => {
    const r = z.object({ produtoId: idZ, quantidade: qtdZ.min(1), pedido: z.string().trim().min(1).max(30), canalId: idZ.nullable() }).parse(await c.req.json())
    if (r.canalId !== null) acharCanal(db, r.canalId)
    return c.json({ id: reservar(db, r, m.agora()) }, 201)
  })
  app.post('/api/reservas/:id/:como{baixar|cancelar}', (c) => {
    encerrarReserva(db, idZ.parse(c.req.param('id')), c.req.param('como') === 'baixar' ? 'baixada' : 'cancelada', m.agora())
    return c.json({ em: iso(m.agora()) })
  })
}
