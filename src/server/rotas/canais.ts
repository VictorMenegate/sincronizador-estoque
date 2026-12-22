import type { Hono } from 'hono'
import { z } from 'zod'
import { pausado } from '../../core/decisao.ts'
import type { Meios } from '../ciclo.ts'
import type { Db } from '../db.ts'
import { acharCanal, iso, listarCanais, type Canal } from '../repo.ts'
import { idZ, pctZ, qtdZ } from './comum.ts'

export interface CanalComAnuncios extends Canal { anuncios: number; pausado: boolean }

const canalZ = z.object({
  modo: z.enum(['desligado', 'simulacao', 'ativo']), seguranca: qtdZ, fatiaPct: pctZ, chamadasMax: qtdZ.min(1).max(5000),
  freios: z.object({
    fonteVelhaMin: z.number().int().min(1).max(10_080), quedaPct: pctZ.min(1), quedaMinimo: qtdZ.min(1), zerosPct: pctZ, zerosMinimo: qtdZ,
  }),
})

export function rotasCanais(app: Hono, db: Db, m: Meios) {
  const achar = (c: { req: { param(n: string): string | undefined } }) => acharCanal(db, idZ.parse(c.req.param('id')))
  const ver = (canal: Canal): CanalComAnuncios => ({
    ...canal, pausado: pausado(canal.pausa, m.agora()),
    anuncios: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM anuncio WHERE canal_id = ?', canal.id)!.n,
  })

  app.get('/api/canais', (c) => c.json(listarCanais(db).map(ver)))

  app.put('/api/canais/:id', async (c) => {
    const { id } = achar(c)
    const p = canalZ.parse(await c.req.json())
    db.run(`UPDATE canal SET modo = ?, seguranca = ?, fatia_pct = ?, chamadas_max = ?, fonte_velha_min = ?, queda_pct = ?, queda_minimo = ?, zeros_pct = ?, zeros_minimo = ? WHERE id = ?`,
      p.modo, p.seguranca, p.fatiaPct, p.chamadasMax, p.freios.fonteVelhaMin, p.freios.quedaPct, p.freios.quedaMinimo, p.freios.zerosPct, p.freios.zerosMinimo, id)
    return c.json(ver(acharCanal(db, id)))
  })

  app.post('/api/canais/:id/pausa', async (c) => {
    const { id } = achar(c)
    const p = z.object({ motivo: z.string().trim().min(1).max(80), minutos: z.number().int().min(1).max(10_080).nullable() }).parse(await c.req.json())
    db.run('UPDATE canal SET pausa_motivo = ?, pausa_ate = ? WHERE id = ?', p.motivo, p.minutos === null ? null : iso(m.agora() + p.minutos * 60_000), id)
    return c.json(ver(acharCanal(db, id)))
  })
  app.delete('/api/canais/:id/pausa', (c) => {
    const { id } = achar(c)
    db.run('UPDATE canal SET pausa_motivo = NULL, pausa_ate = NULL WHERE id = ?', id)
    return c.json(ver(acharCanal(db, id)))
  })

  app.put('/api/canais/:id/simulador', async (c) => {
    const { id } = achar(c)
    const p = z.object({ falhaPct: pctZ, rajada: qtdZ.min(1).max(5000), fora: z.boolean() }).parse(await c.req.json())
    db.run('UPDATE canal SET sim_falha_pct = ?, sim_rajada = ?, sim_fora = ? WHERE id = ?', p.falhaPct, p.rajada, p.fora ? 1 : 0, id)
    return c.json(ver(acharCanal(db, id)))
  })
}
