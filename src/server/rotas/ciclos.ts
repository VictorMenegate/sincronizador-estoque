import type { Hono } from 'hono'
import { z } from 'zod'
import type { Motivo, Resultado } from '../../core/decisao.ts'
import { lerConfig, rodarCiclo, type Meios } from '../ciclo.ts'
import type { Db } from '../db.ts'
import { ErroDeRegra } from '../erros.ts'
import { listarCiclos, type ResumoCiclo } from '../repo.ts'
import { idZ } from './comum.ts'

export interface ItemDoCiclo {
  canalId: number; produtoId: number; sku: string; nome: string; antes: number | null; esperado: number
  resultado: Resultado; motivo: Motivo | null; tentativas: number; erro: string | null
}
export interface DetalheCiclo { ciclo: ResumoCiclo; nomes: Record<number, string>; itens: ItemDoCiclo[] }

export function rotasCiclos(app: Hono, db: Db, m: Meios) {
  app.get('/api/ciclos', (c) => c.json(listarCiclos(db, { limite: z.coerce.number().int().min(1).max(200).default(60).parse(c.req.query('limite')) })))

  app.get('/api/ciclos/:id', (c) => {
    const id = idZ.parse(c.req.param('id'))
    const ciclo = listarCiclos(db, { limite: 1, id })[0]
    if (!ciclo) throw new ErroDeRegra('Ciclo não encontrado', 404)
    const corpo: DetalheCiclo = {
      ciclo,
      nomes: Object.fromEntries(db.all<{ id: number; nome: string }>('SELECT id, nome FROM canal').map((x) => [x.id, x.nome])),
      itens: db.all<ItemDoCiclo>(
        `SELECT i.canal_id AS canalId, i.produto_id AS produtoId, p.sku, p.nome, i.antes, i.esperado, i.resultado, i.motivo, i.tentativas, i.erro
         FROM ciclo_item i JOIN produto p ON p.id = i.produto_id WHERE i.ciclo_id = ? ORDER BY i.canal_id, p.sku`, id),
    }
    return c.json(corpo)
  })

  app.post('/api/ciclos', async (c) => {
    const { tipo } = z.object({ tipo: z.enum(['publicacao', 'conferencia']) }).parse(await c.req.json())
    const id = await rodarCiclo(db, m, tipo)
    return c.json(listarCiclos(db, { limite: 1, id })[0], 201)
  })

  app.get('/api/config', (c) => c.json(lerConfig(db)))
  app.put('/api/config', async (c) => {
    const p = z.object({ automatico: z.boolean(), intervaloMin: z.number().int().min(1).max(1440) }).parse(await c.req.json())
    db.run('UPDATE config SET automatico = ?, intervalo_min = ? WHERE id = 1', p.automatico ? 1 : 0, p.intervaloMin)
    return c.json(p)
  })
}
