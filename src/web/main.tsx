import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { usarTransporte } from './kit/api.ts'
import { Avisos } from './kit/ui.tsx'
import './kit/kit.css'
import './app.css'

if (import.meta.env.MODE === 'demo') {
  const [{ abrirNavegador }, { createApp }, { criarTabelas, semear }, { rodarSeDevido }] = await Promise.all([
    import('../demo/db-navegador.ts'), import('../server/app.ts'), import('../server/schema.ts'),
    import('../server/ciclo.ts'),
  ])
  const db = await abrirNavegador()
  criarTabelas(db)
  semear(db)
  const app = createApp(db)
  setInterval(() => { void rodarSeDevido(db).catch(console.error) }, 15_000)
  usarTransporte(async (url, init) => app.request(url, init))
}

createRoot(document.getElementById('root')!).render(<><App /><Avisos /></>)
