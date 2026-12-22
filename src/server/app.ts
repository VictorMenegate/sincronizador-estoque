import { Hono } from 'hono'
import { meiosPadrao, type Meios } from './ciclo.ts'
import type { Db } from './db.ts'
import { tratarErros } from './erros.ts'
import { rotasCanais } from './rotas/canais.ts'
import { rotasCiclos } from './rotas/ciclos.ts'
import { rotasEstoque } from './rotas/estoque.ts'
import { rotasMapa } from './rotas/mapa.ts'

export function createApp(db: Db, meios: Partial<Meios> = {}) {
  const m = { ...meiosPadrao, ...meios }
  const app = new Hono()
  tratarErros(app)
  rotasMapa(app, db, m)
  rotasCiclos(app, db, m)
  rotasCanais(app, db, m)
  rotasEstoque(app, db, m)
  return app
}
