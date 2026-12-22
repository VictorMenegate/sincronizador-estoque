import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createApp } from './app.ts'
import { rodarSeDevido } from './ciclo.ts'
import { abrirNode } from './db-node.ts'
import { criarTabelas, semear } from './schema.ts'

const db = abrirNode(process.env.DB_PATH ?? 'app.db')
criarTabelas(db)
semear(db)

const raiz = new Hono()
raiz.route('/', createApp(db))
raiz.use('/*', serveStatic({ root: './dist' }))

const port = Number(process.env.PORT ?? 3000)
const hostname = process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
serve({ fetch: raiz.fetch, port, hostname }, () => console.log(`Pronto em http://localhost:${port}`))

setInterval(() => { rodarSeDevido(db).catch((e) => console.error('Ciclo automático falhou:', e)) }, 15_000)
