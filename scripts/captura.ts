/** Sobe o app com banco em memória, abre cada rota e grava docs/*.png. Falha se houver erro no console ou rolagem lateral. */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const { telas } = JSON.parse(readFileSync('docs/telas.json', 'utf8')) as { telas: { nome: string; rota: string }[] }
const porta = 20000 + (process.pid % 20000)
const servidor = spawn('node', ['src/server/index.ts'], { env: { ...process.env, PORT: String(porta), DB_PATH: ':memory:' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, falha) => {
  servidor.stdout.on('data', (d) => { if (String(d).includes('Pronto')) ok() })
  servidor.on('exit', (c) => falha(new Error(`servidor saiu com ${c}`)))
})
const problemas: string[] = []
// Se o navegador não abrir, o servidor filho não pode ficar para trás.
const nav = await chromium.launch({ executablePath: process.env.CHROMIUM }).catch((e) => { servidor.removeAllListeners('exit'); servidor.kill(); throw e })
try {
  for (const [sufixo, viewport] of [['', { width: 1360, height: 860 }], ['-celular', { width: 390, height: 844 }]] as const) {
    const pagina = await nav.newPage({ viewport, colorScheme: 'light', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
    let rota = ''
    pagina.on('console', (m) => { if (m.type() === 'error') problemas.push(`${rota}: ${m.text()}`) })
    pagina.on('pageerror', (e) => problemas.push(`${rota}: ${e.message}`))
    for (const t of telas) {
      rota = t.rota + sufixo
      await pagina.goto(`http://localhost:${porta}/#${t.rota}`)
      await pagina.waitForLoadState('networkidle')
      // Trocar só o hash não reinicia o networkidle: espera a tela sair do estado de carga.
      await pagina.waitForTimeout(150)
      await pagina.waitForFunction(() => document.querySelector('h1, .tv time') && !document.querySelector('.carregando'))
      const sobra = await pagina.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (sobra > 0) problemas.push(`${rota}: ${sobra}px de rolagem lateral`)
      await pagina.screenshot({ path: `docs/${t.nome}${sufixo}.png` })
    }
    await pagina.close()
  }
} finally {
  await nav.close()
  servidor.removeAllListeners('exit')
  servidor.kill()
}
if (problemas.length) { console.error(problemas.join('\n')); process.exit(1) }
console.log('Capturas ok')
