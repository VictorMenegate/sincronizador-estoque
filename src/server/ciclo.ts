import { cicloDevido, ordenarEnvio, pausado, type Resultado } from '../core/decisao.ts'
import { enviar, FalhaCanal, type AdaptadorCanal, type Politica, type Relatorio } from '../core/envio.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { acharCanal, carregarEstoque, iso, listarCanais, planejar, type Canal, type ItemPlano } from './repo.ts'
import { canalSimulado } from './simulador.ts'
import { ocupada, renovar, soltar, tomar } from './trava.ts'

export interface Meios {
  agora(): number
  esperar(ms: number): Promise<void>
  sorteio(): number
  adaptador(db: Db, canal: Canal): AdaptadorCanal
}
export const meiosPadrao: Meios = {
  agora: Date.now,
  esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
  sorteio: Math.random,
  adaptador: (db, canal) => canalSimulado(db, canal, Math.random),
}

const TRAVA = 'ciclo'
const PAUSA_AUTOMATICA_MS = 30 * 60_000
const CICLOS_GUARDADOS = 300
export const POLITICA: Omit<Politica, 'chamadasMax'> = {
  tentativas: 4, esperaBaseMs: 60, esperaTetoMs: 1000, esperaTotalMs: 8000, falhasSeguidas: 3,
}

export const emAndamento = (db: Db, agora: number) => ocupada(db, TRAVA, agora)

/** Fonte de pé confirma o saldo dos seus produtos; a parada deixa a leitura envelhecer. */
export function lerFontes(db: Db, agora: number) {
  db.tx(() => {
    db.run('UPDATE fonte SET lida_em = ? WHERE parada = 0', iso(agora))
    db.run("UPDATE produto SET lido_em = ? WHERE tipo = 'simples' AND fonte_id IN (SELECT id FROM fonte WHERE parada = 0)", iso(agora))
  })
}

export function guardarLeitura(db: Db, canal: Canal, lidos: Map<string, number>, agora: number) {
  db.tx(() => {
    for (const a of db.all<{ id: number; sku: string }>('SELECT p.id, p.sku FROM anuncio a JOIN produto p ON p.id = a.produto_id WHERE a.canal_id = ?', canal.id)) {
      db.run('UPDATE anuncio SET lido = ?, lido_em = ? WHERE canal_id = ? AND produto_id = ?', lidos.get(a.sku) ?? null, iso(agora), canal.id, a.id)
    }
  })
}

export type RelatorioCanal = Pick<Relatorio, 'itens' | 'chamadas' | 'esperaMs' | 'instavel'>
const SEM_ENVIO: RelatorioCanal = { itens: [], chamadas: 0, esperaMs: 0, instavel: false }

/** Grava o que aconteceu com cada anúncio, atualiza o que sabemos do canal e pausa se ele ficou instável. */
export function registrarCanal(db: Db, cicloId: number, canal: Canal, plano: ItemPlano[], r: RelatorioCanal, agora: number, nota: string | null = null) {
  const enviados = new Map(r.itens.map((i) => [i.sku, i]))
  const parado: Record<Exclude<ItemPlano['decisao']['acao'], 'publicar'>, Resultado> = { simular: 'simulado', manter: 'igual', segurar: 'segurado' }
  db.tx(() => {
    let divergentes = 0
    for (const i of plano) {
      const e = enviados.get(i.sku)
      const resultado = i.decisao.acao === 'publicar' ? e?.resultado ?? 'adiado' : parado[i.decisao.acao]
      db.run(`INSERT INTO ciclo_item (ciclo_id, canal_id, produto_id, antes, esperado, resultado, motivo, tentativas, erro) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        cicloId, canal.id, i.produtoId, i.noCanal, i.esperado, resultado, i.decisao.motivo, e?.tentativas ?? 0, e?.erro ?? null)
      if (resultado === 'publicado') {
        db.run('UPDATE anuncio SET lido = ?1, lido_em = ?2, publicado = ?1, publicado_em = ?2 WHERE canal_id = ?3 AND produto_id = ?4', i.esperado, iso(agora), canal.id, i.produtoId)
        db.run('DELETE FROM liberacao WHERE canal_id = ? AND produto_id = ?', canal.id, i.produtoId)
      }
      // Número certo em canal ativo vale como publicado: é a referência para notar edição por fora.
      if (resultado === 'igual' && canal.modo === 'ativo') db.run('UPDATE anuncio SET publicado = ? WHERE canal_id = ? AND produto_id = ?', i.esperado, canal.id, i.produtoId)
      const diverge = resultado !== 'publicado' && i.noCanal !== null && i.noCanal !== i.esperado
      if (diverge) divergentes++
      marcarDivergencia(db, canal.id, i.produtoId, diverge, agora)
    }
    let aviso = nota
    if (r.instavel) {
      aviso = 'Canal instável, pausado por 30 min'
      db.run('UPDATE canal SET pausa_motivo = ?, pausa_ate = ? WHERE id = ?', 'Falhas seguidas no envio', iso(agora + PAUSA_AUTOMATICA_MS), canal.id)
    } else if (!aviso && r.itens.some((i) => i.resultado === 'adiado')) aviso = 'Limite do ciclo atingido'
    db.run('INSERT INTO ciclo_canal (ciclo_id, canal_id, modo, nota, chamadas, espera_ms, divergentes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      cicloId, canal.id, canal.modo, aviso, r.chamadas, r.esperaMs, divergentes)
  })
}

function marcarDivergencia(db: Db, canalId: number, produtoId: number, diverge: boolean, agora: number) {
  db.run('UPDATE anuncio SET divergente_desde = CASE WHEN ?1 = 1 THEN COALESCE(divergente_desde, ?2) END WHERE canal_id = ?3 AND produto_id = ?4',
    diverge ? 1 : 0, iso(agora), canalId, produtoId)
}

export const abrirCiclo = (db: Db, tipo: 'publicacao' | 'conferencia', origem: 'manual' | 'automatico', agora: number) =>
  db.run("INSERT INTO ciclo (tipo, origem, estado, inicio) VALUES (?, ?, 'rodando', ?)", tipo, origem, iso(agora)).id
export const fecharCiclo = (db: Db, id: number, estado: 'concluido' | 'falhou', agora: number, erro: string | null = null) =>
  db.run('UPDATE ciclo SET estado = ?, fim = ?, erro = ? WHERE id = ?', estado, iso(agora), erro, id)

async function lerCanal(db: Db, canal: Canal, adaptador: AdaptadorCanal, m: Meios): Promise<string | null> {
  try {
    guardarLeitura(db, canal, await adaptador.ler(), m.agora())
    return null
  } catch (e) {
    if (!(e instanceof FalhaCanal)) throw e
    return e.message
  }
}

/** Um ciclo por vez. A leitura do estoque é refeita a cada canal, porque pedidos entram durante o envio. */
export async function rodarCiclo(db: Db, m: Meios, tipo: 'publicacao' | 'conferencia', origem: 'manual' | 'automatico' = 'manual'): Promise<number> {
  const dono = crypto.randomUUID()
  const conferir = () => { if (!renovar(db, TRAVA, dono, m.agora())) throw new ErroDeRegra('O ciclo perdeu a trava para outro processo', 409) }
  const id = db.tx(() => {
    if (!tomar(db, TRAVA, dono, m.agora())) throw new ErroDeRegra('Já há um ciclo em andamento', 409)
    // Com a trava na mão, qualquer ciclo ainda "rodando" é de um processo que morreu.
    db.run("UPDATE ciclo SET estado = 'interrompido', fim = ? WHERE estado = 'rodando'", iso(m.agora()))
    return abrirCiclo(db, tipo, origem, m.agora())
  })
  try {
    if (tipo === 'publicacao') lerFontes(db, m.agora())
    for (const { id: canalId } of listarCanais(db)) {
      conferir()
      const canal = acharCanal(db, canalId)
      if (canal.modo === 'desligado') continue
      const adaptador = m.adaptador(db, canal)
      const falhaLeitura = await lerCanal(db, canal, adaptador, m)
      conferir()
      const agora = m.agora()
      const plano = planejar(db, canal, carregarEstoque(db, agora, tipo === 'conferencia'), agora)
      const semLeitura: ItemPlano[] = plano.map((i) => ({ ...i, decisao: { acao: 'segurar', motivo: pausado(canal.pausa, agora) ? 'canal_pausado' : 'sem_leitura' } }))
      if (tipo === 'conferencia') {
        db.tx(() => {
          const divergem = plano.filter((i) => i.noCanal !== null && i.noCanal !== i.esperado)
          for (const i of plano) marcarDivergencia(db, canal.id, i.produtoId, divergem.includes(i), agora)
          db.run('INSERT INTO ciclo_canal (ciclo_id, canal_id, modo, nota, divergentes) VALUES (?, ?, ?, ?, ?)', id, canal.id, canal.modo, falhaLeitura, divergem.length)
        })
        continue
      }
      if (falhaLeitura) { registrarCanal(db, id, canal, semLeitura, SEM_ENVIO, agora, falhaLeitura); continue }
      const fila = ordenarEnvio(plano.flatMap((i) => (i.decisao.acao === 'publicar' ? [{ sku: i.sku, noCanal: i.noCanal!, esperado: i.esperado }] : [])))
      const r = await enviar(fila.map((i) => ({ sku: i.sku, quantidade: i.esperado })), adaptador,
        { ...POLITICA, chamadasMax: canal.chamadasMax }, { esperar: m.esperar, sorteio: m.sorteio, conferir })
      conferir()
      registrarCanal(db, id, canal, plano, r, m.agora())
    }
    fecharCiclo(db, id, 'concluido', m.agora())
    db.run('DELETE FROM ciclo WHERE id <= ?', id - CICLOS_GUARDADOS)
    return id
  } catch (e) {
    db.run("UPDATE ciclo SET estado = 'falhou', fim = ?, erro = ? WHERE id = ? AND estado = 'rodando'",
      iso(m.agora()), e instanceof ErroDeRegra ? e.message : 'Erro interno', id)
    throw e
  } finally {
    soltar(db, TRAVA, dono)
  }
}

export function lerConfig(db: Db) {
  const c = db.get<{ automatico: number; intervalo: number }>('SELECT automatico, intervalo_min AS intervalo FROM config WHERE id = 1')!
  return { automatico: c.automatico === 1, intervaloMin: c.intervalo }
}

/** Chamado de tempos em tempos pelo servidor (ou pela página, na demo). */
export async function rodarSeDevido(db: Db, m: Meios = meiosPadrao): Promise<number | null> {
  const ultimo = db.get<{ inicio: string }>("SELECT inicio FROM ciclo WHERE tipo = 'publicacao' ORDER BY id DESC LIMIT 1")
  if (emAndamento(db, m.agora()) || !cicloDevido(lerConfig(db), ultimo ? Date.parse(ultimo.inicio) : null, m.agora())) return null
  return rodarCiclo(db, m, 'publicacao', 'automatico')
}
