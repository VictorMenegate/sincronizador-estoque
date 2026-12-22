import { ordenarEnvio } from '../core/decisao.ts'
import type { Enviado } from '../core/envio.ts'
import { abrirCiclo, fecharCiclo, guardarLeitura, lerFontes, registrarCanal, type RelatorioCanal } from './ciclo.ts'
import type { Db } from './db.ts'
import { encerrarReserva, mover, reservar } from './estoque.ts'
import { acharCanal, carregarEstoque, iso, listarCanais, planejar, type Canal } from './repo.ts'

const MIN = 60_000
const DEPOSITO = 1, BALCAO = 2
const PRODUTOS: [sku: string, nome: string, fonte: number, fisico: number, seguranca: number][] = [
  ['CAF-ESP-250', 'Café espresso 250 g', DEPOSITO, 96, 6], ['CAF-ESP-1K', 'Café espresso 1 kg', DEPOSITO, 44, 3],
  ['CAF-FIL-250', 'Café filtrado 250 g', DEPOSITO, 132, 6], ['CAF-DES-250', 'Café descafeinado 250 g', DEPOSITO, 26, 2],
  ['FLT-102', 'Filtro de papel 102', DEPOSITO, 214, 10], ['FLT-103', 'Filtro de papel 103', DEPOSITO, 88, 8],
  ['COA-VID', 'Coador de vidro', DEPOSITO, 41, 2], ['COA-CER', 'Coador de cerâmica', DEPOSITO, 23, 2],
  ['JAR-600', 'Jarra de vidro 600 ml', DEPOSITO, 37, 2], ['CHA-BIC', 'Chaleira bico fino', DEPOSITO, 21, 1],
  ['MOE-MAN', 'Moedor manual', DEPOSITO, 19, 1], ['MOE-ELE', 'Moedor elétrico', DEPOSITO, 13, 1],
  ['BAL-TIM', 'Balança com timer', DEPOSITO, 28, 1], ['PRE-600', 'Prensa francesa 600 ml', DEPOSITO, 24, 1],
  ['ITA-006', 'Cafeteira italiana', DEPOSITO, 18, 1], ['XIC-080', 'Xícara de espresso', BALCAO, 92, 4],
  ['CAN-300', 'Caneca esmaltada', BALCAO, 66, 4], ['GAR-1L', 'Garrafa térmica 1 L', BALCAO, 15, 1],
  ['LIM-PAS', 'Pastilha de limpeza', BALCAO, 48, 3],
]
const KITS: [sku: string, nome: string, itens: [sku: string, quantidade: number][]][] = [
  ['KIT-COADO', 'Kit coado em casa', [['COA-VID', 1], ['JAR-600', 1], ['FLT-102', 1]]],
  ['KIT-BARISTA', 'Kit barista', [['BAL-TIM', 1], ['CHA-BIC', 1], ['MOE-MAN', 1]]],
  ['KIT-ESPRESSO', 'Kit espresso', [['CAF-ESP-250', 2], ['XIC-080', 4]]],
  ['KIT-MANHA', 'Kit café da manhã', [['CAF-FIL-250', 2], ['CAN-300', 2]]],
  ['KIT-PRENSA', 'Kit prensa', [['PRE-600', 1], ['CAF-FIL-250', 1]]],
]

/** Mesma sequência em toda máquina; só as datas andam com o dia. */
function dado(semente: number) {
  let s = semente
  return (n: number) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }
}

/**
 * Dados fictícios, com o banco vazio. O histórico não é inventado linha a linha: a semente mexe no estoque
 * e passa pelo mesmo planejamento e registro dos ciclos reais, só com o envio respondendo na hora.
 */
export function semear(db: Db, agora = Date.now()) {
  if (db.get('SELECT 1 FROM produto LIMIT 1')) return
  db.tx(() => {
    const sorte = dado(20)
    const inicio = agora - 12 * 15 * MIN - 4 * MIN
    db.run('INSERT INTO config (id) VALUES (1)')
    db.run("INSERT INTO fonte (id, nome) VALUES (1, 'Depósito'), (2, 'Balcão')")
    const id = new Map<string, number>()
    for (const [sku, nome, fonte, fisico, seguranca] of PRODUTOS) {
      const novo = db.run("INSERT INTO produto (sku, nome, tipo, fonte_id, seguranca) VALUES (?, ?, 'simples', ?, ?)", sku, nome, fonte, seguranca).id
      id.set(sku, novo)
      mover(db, novo, fisico, 'Saldo inicial', inicio - 60 * MIN, true)
    }
    for (const [sku, nome, itens] of KITS) {
      const kit = db.run("INSERT INTO produto (sku, nome, tipo) VALUES (?, ?, 'kit')", sku, nome).id
      id.set(sku, kit)
      for (const [c, q] of itens) db.run('INSERT INTO kit_item (kit_id, componente_id, quantidade) VALUES (?, ?, ?)', kit, id.get(c)!, q)
    }
    const canal = (nome: string, modo: string, fatia: number, seguranca: number, falha: number) =>
      db.run('INSERT INTO canal (nome, modo, fatia_pct, seguranca, sim_falha_pct) VALUES (?, ?, ?, ?, ?)', nome, modo, fatia, seguranca, falha).id
    const loja = canal('Loja própria', 'ativo', 100, 0, 0)
    const mercadao = canal('Mercadão', 'ativo', 60, 1, 12)
    const vitrine = canal('Vitrine', 'ativo', 40, 1, 5)
    const praca = canal('Praça Nova', 'simulacao', 30, 2, 0)
    const balaio = canal('Balaio', 'ativo', 30, 1, 0)
    const emporio = canal('Empório', 'desligado', 20, 2, 0)

    const fora: Record<number, string[]> = {
      [mercadao]: ['LIM-PAS'], [vitrine]: ['FLT-103', 'CAF-ESP-1K'], [praca]: ['MOE-ELE', 'GAR-1L', 'KIT-ESPRESSO'],
      [balaio]: ['CAF-DES-250', 'KIT-BARISTA', 'ITA-006', 'COA-CER'], [emporio]: ['LIM-PAS', 'FLT-103', 'KIT-PRENSA', 'KIT-MANHA'],
    }
    lerFontes(db, inicio)
    for (const c of listarCanais(db)) {
      for (const [sku, produto] of id) {
        if (fora[c.id]?.includes(sku)) continue
        db.run('INSERT INTO anuncio (canal_id, produto_id) VALUES (?, ?)', c.id, produto)
        db.run('INSERT INTO remoto (canal_id, produto_id, quantidade) VALUES (?, ?, 0)', c.id, produto)
      }
      // Ao ligar a ferramenta, cada canal já mostrava algum número, nem sempre o certo.
      for (const i of planejar(db, c, carregarEstoque(db, inicio), inicio)) {
        const desvio = c.id === praca ? sorte(13) - 5 : sorte(4) === 0 ? sorte(5) - 2 : 0
        db.run('UPDATE remoto SET quantidade = ? WHERE canal_id = ? AND produto_id = ?', Math.max(0, i.esperado + desvio), c.id, i.produtoId)
      }
    }
    db.run('UPDATE anuncio SET teto = 40 WHERE canal_id = ? AND produto_id = ?', mercadao, id.get('CAF-FIL-250')!)

    let pedido = 4180
    const vendaveis = [...id.values()]
    const vender = (em: number) => {
      const produtoId = vendaveis[sorte(vendaveis.length)]!
      const canalId = [null, loja, loja, mercadao, vitrine][sorte(5)]!
      const quantidade = 1 + sorte(2)
      const { livre } = carregarEstoque(db, em).saldos.get(produtoId)!
      const anunciado = canalId === null || db.get('SELECT 1 FROM remoto WHERE canal_id = ? AND produto_id = ? AND quantidade >= ?', canalId, produtoId, quantidade)
      if (livre >= quantidade + 2 && anunciado) reservar(db, { produtoId, quantidade, pedido: `P-${++pedido}`, canalId }, em)
    }
    const fechar = (c: Canal, cicloId: number, em: number, passo: number) => {
      if (c.modo === 'desligado') return
      const falhou = c.id === balaio && passo <= 1
      if (!falhou) {
        guardarLeitura(db, c, new Map(db.all<{ sku: string; q: number }>(
          'SELECT p.sku, r.quantidade AS q FROM remoto r JOIN produto p ON p.id = r.produto_id WHERE r.canal_id = ?', c.id).map((l) => [l.sku, l.q])), em)
      }
      const plano = planejar(db, c, carregarEstoque(db, em), em)
      const fila = ordenarEnvio(plano.flatMap((i) => (i.decisao.acao === 'publicar' ? [{ sku: i.sku, noCanal: i.noCanal!, esperado: i.esperado }] : [])))
      const itens = fila.map(({ sku }, n): Enviado => {
        if (falhou) return n < 3 ? { sku, resultado: 'falhou', tentativas: 4, erro: 'Canal fora do ar' } : { sku, resultado: 'adiado', tentativas: 0, erro: null }
        if (c.id === mercadao && passo === 0 && n === 1) return { sku, resultado: 'falhou', tentativas: 4, erro: 'Erro 503 do canal' }
        return { sku, resultado: 'publicado', tentativas: c.id === mercadao && sorte(5) === 0 ? 2 : 1, erro: null }
      })
      for (const i of itens) {
        if (i.resultado !== 'publicado') continue
        const { esperado } = plano.find((p) => p.sku === i.sku)!
        db.run('UPDATE remoto SET quantidade = ? WHERE canal_id = ? AND produto_id = ?', esperado, c.id, id.get(i.sku)!)
      }
      const chamadas = itens.reduce((s, i) => s + i.tentativas, 0)
      const relatorio: RelatorioCanal = { itens, chamadas, esperaMs: (chamadas - itens.length) * 90 * (chamadas > itens.length ? 1 : 0), instavel: falhou && itens.length >= 3 }
      registrarCanal(db, cicloId, c, plano, relatorio, em)
    }

    for (let passo = 12; passo >= 0; passo--) {
      const em = agora - 4 * MIN - passo * 15 * MIN
      for (let n = 3 + sorte(4); n > 0; n--) vender(em - (1 + n) * MIN)
      const abertas = db.all<{ id: number }>("SELECT id FROM reserva WHERE estado = 'aberta' ORDER BY id")
      if (abertas.length > 14) for (const r of abertas.slice(0, 4)) encerrarReserva(db, r.id, r.id % 11 === 0 ? 'cancelada' : 'baixada', em - MIN)
      if (passo === 9) mover(db, id.get('CAF-FIL-250')!, 24, 'Entrada da torra', em - 3 * MIN)
      if (passo === 6) mover(db, id.get('JAR-600')!, 12, 'Compra recebida', em - 2 * MIN)
      if (passo === 5) db.run('UPDATE fonte SET parada = 1 WHERE id = ?', BALCAO)
      if (passo === 1) {
        mover(db, id.get('FLT-102')!, 41 - db.get<{ f: number }>('SELECT fisico AS f FROM produto WHERE id = ?', id.get('FLT-102')!)!.f, 'Inventário', em - 4 * MIN, true)
        db.run('UPDATE canal SET sim_fora = 1 WHERE id = ?', balaio)
      }
      if (passo === 0) db.run('UPDATE canal SET seguranca = 15 WHERE id = ?', vitrine)
      lerFontes(db, em)
      const ciclo = abrirCiclo(db, 'publicacao', passo % 5 === 3 ? 'manual' : 'automatico', em)
      for (const { id: c } of listarCanais(db)) fechar(acharCanal(db, c), ciclo, em, passo)
      fecharCiclo(db, ciclo, 'concluido', em + 1800 + sorte(2600))
    }

    // Depois do último ciclo: vendas novas, alguém mexeu direto no canal e uma conferência percebeu.
    db.run('UPDATE remoto SET quantidade = quantidade + 9 WHERE canal_id = ? AND produto_id = ?', loja, id.get('PRE-600')!)
    db.run('UPDATE remoto SET quantidade = 2 WHERE canal_id = ? AND produto_id = ?', mercadao, id.get('COA-VID')!)
    reservar(db, { produtoId: id.get('MOE-ELE')!, quantidade: 3, pedido: `P-${++pedido}`, canalId: loja }, agora - 3 * MIN)
    reservar(db, { produtoId: id.get('BAL-TIM')!, quantidade: 6, pedido: `P-${++pedido}`, canalId: null }, agora - 3 * MIN)
    const ciclo = abrirCiclo(db, 'conferencia', 'manual', agora - 2 * MIN)
    for (const c of listarCanais(db)) {
      if (c.modo === 'desligado' || c.simulador.fora) continue
      guardarLeitura(db, c, new Map(db.all<{ sku: string; q: number }>(
        'SELECT p.sku, r.quantidade AS q FROM remoto r JOIN produto p ON p.id = r.produto_id WHERE r.canal_id = ?', c.id).map((l) => [l.sku, l.q])), agora - 2 * MIN)
      const divergem = planejar(db, c, carregarEstoque(db, agora, true), agora).filter((i) => i.noCanal !== i.esperado)
      for (const i of divergem) db.run('UPDATE anuncio SET divergente_desde = COALESCE(divergente_desde, ?) WHERE canal_id = ? AND produto_id = ?', iso(agora - 2 * MIN), c.id, i.produtoId)
      db.run('INSERT INTO ciclo_canal (ciclo_id, canal_id, modo, divergentes) VALUES (?, ?, ?, ?)', ciclo, c.id, c.modo, divergem.length)
    }
    fecharCiclo(db, ciclo, 'concluido', agora - 2 * MIN + 700)
  })
}
