import { beforeEach, describe, expect, test } from 'vitest'
import { FalhaCanal, type AdaptadorCanal } from '../src/core/envio.ts'
import { createApp } from '../src/server/app.ts'
import { emAndamento, rodarSeDevido, type Meios } from '../src/server/ciclo.ts'
import type { Db } from '../src/server/db.ts'
import { abrirNode } from '../src/server/db-node.ts'
import type { Canal, ResumoCiclo } from '../src/server/repo.ts'
import type { DetalheCelula, Divergencia, Mapa } from '../src/server/rotas/mapa.ts'
import { criarTabelas, semear } from '../src/server/schema.ts'
import { canalSimulado } from '../src/server/simulador.ts'
import { tomar, VALIDADE_MS } from '../src/server/trava.ts'

const INICIO = Date.parse('2026-03-10T15:00:00Z')
const LOJA = 1, MERCADAO = 2, VITRINE = 3, PRACA = 4, BALAIO = 5, EMPORIO = 6
let db: Db, agora: number, meios: Meios, app: ReturnType<typeof createApp>
let trocar: ((c: Canal, a: AdaptadorCanal) => AdaptadorCanal) | null

beforeEach(() => {
  db = abrirNode()
  criarTabelas(db)
  agora = INICIO
  semear(db, agora)
  trocar = null
  meios = {
    agora: () => agora, esperar: async () => {}, sorteio: () => 0.5,
    adaptador: (d, c) => { const a = canalSimulado(d, { ...c, simulador: { ...c.simulador, falhaPct: 0 } }, () => 0.5); return trocar ? trocar(c, a) : a },
  }
  app = createApp(db, meios)
})
async function pedir<T = { erro: string }>(url: string, metodo = 'GET', corpo?: unknown) {
  const r = await app.request(url, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) })
  return { status: r.status, dados: (r.status === 204 ? null : await r.json()) as T }
}
const id = (sku: string) => db.get<{ id: number }>('SELECT id FROM produto WHERE sku = ?', sku)!.id
const remoto = (canal: number, sku: string) => db.get<{ q: number }>('SELECT quantidade AS q FROM remoto WHERE canal_id = ? AND produto_id = ?', canal, id(sku))!.q
const celula = async (canal: number, sku: string) => (await pedir<DetalheCelula>(`/api/celulas/${canal}/${id(sku)}`)).dados
const publicar = () => pedir<ResumoCiclo>('/api/ciclos', 'POST', { tipo: 'publicacao' })

describe('semente', () => {
  test('é determinística e não duplica', () => {
    const outra = abrirNode()
    criarTabelas(outra)
    semear(outra, INICIO)
    semear(db, INICIO)
    const tudo = (d: Db) => ['remoto', 'anuncio', 'reserva', 'ciclo_item', 'movimento'].map((t) => d.all(`SELECT * FROM ${t}`))
    expect(tudo(outra)).toEqual(tudo(db))
  })
  test('o mapa mostra os freios em ação', async () => {
    const { dados } = await pedir<Mapa>('/api/mapa')
    const causas = new Set(dados.linhas.flatMap((l) => l.celulas.map((c) => c.causa)))
    for (const c of ['queda_brusca', 'muitos_zeros', 'fonte_velha', 'canal_pausado', 'simulacao', 'mudou_no_canal', 'aguardando', 'falha_envio'] as const) expect(causas).toContain(c)
    expect(dados.canais).toHaveLength(6)
  })
})

describe('ciclo', () => {
  test('corrige o que pode, segura o que deve e não escreve em simulação nem em canal desligado', async () => {
    const antes = db.all('SELECT * FROM remoto WHERE canal_id IN (?, ?) ORDER BY canal_id, produto_id', PRACA, EMPORIO)
    const { status, dados } = await publicar()
    expect(status).toBe(201)
    expect(dados.estado).toBe('concluido')
    expect(remoto(LOJA, 'PRE-600')).toBe((await celula(LOJA, 'PRE-600')).anuncio!.esperado)
    expect((await celula(LOJA, 'FLT-102')).anuncio!.decisao).toEqual({ acao: 'segurar', motivo: 'queda_brusca' })
    expect(db.all('SELECT * FROM remoto WHERE canal_id IN (?, ?) ORDER BY canal_id, produto_id', PRACA, EMPORIO)).toEqual(antes)
    expect(dados.canais.map((c) => c.canalId)).not.toContain(EMPORIO)
  })
  test('segundo ciclo sem mudança não publica nada', async () => {
    await publicar()
    const { dados } = await publicar()
    expect(dados.canais.reduce((s, c) => s + c.publicado, 0)).toBe(0)
  })
  test('a conferência lê, aponta e não escreve', async () => {
    await publicar()
    await pedir(`/api/celulas/${LOJA}/${id('MOE-MAN')}/remoto`, 'PUT', { quantidade: 99 })
    const { dados } = await pedir<ResumoCiclo>('/api/ciclos', 'POST', { tipo: 'conferencia' })
    expect(dados.tipo).toBe('conferencia')
    expect(remoto(LOJA, 'MOE-MAN')).toBe(99)
    expect((await celula(LOJA, 'MOE-MAN')).anuncio!.causa).toBe('mudou_no_canal')
    await publicar()
    expect(remoto(LOJA, 'MOE-MAN')).toBeLessThan(99)
  })
  test('só um por vez', async () => {
    const [a, b] = await Promise.all([publicar(), publicar()])
    expect([a.status, b.status].sort()).toEqual([201, 409])
    expect(emAndamento(db, agora)).toBe(false)
    expect((await publicar()).status).toBe(201)
  })
  test('trava abandonada vence e o ciclo órfão fica como interrompido', async () => {
    tomar(db, 'ciclo', 'morto', agora)
    const orfao = db.run("INSERT INTO ciclo (tipo, origem, estado, inicio) VALUES ('publicacao', 'automatico', 'rodando', ?)", new Date(agora).toISOString()).id
    expect((await publicar()).status).toBe(409)
    agora += VALIDADE_MS
    expect((await publicar()).status).toBe(201)
    expect((await pedir<{ ciclo: ResumoCiclo }>(`/api/ciclos/${orfao}`)).dados.ciclo.estado).toBe('interrompido')
  })
  test('quem perde a trava no meio para de escrever e não solta a do outro', async () => {
    trocar = (_, a) => ({ ...a, ler: async () => { agora += VALIDADE_MS; tomar(db, 'ciclo', 'outro', agora); return a.ler() } })
    const antes = db.all('SELECT * FROM remoto')
    expect((await publicar()).status).toBe(409)
    expect(db.all('SELECT * FROM remoto')).toEqual(antes)
    expect(db.get<{ dono: string }>('SELECT dono FROM trava')!.dono).toBe('outro')
  })
  test('erro inesperado marca o ciclo como falho e solta a trava', async () => {
    trocar = () => ({ ler: async () => { throw new TypeError('quebrou') }, publicar: async () => {} })
    const erro = console.error
    console.error = () => {}
    try { expect((await publicar()).status).toBe(500) } finally { console.error = erro }
    expect((await pedir<ResumoCiclo[]>('/api/ciclos')).dados[0]).toMatchObject({ estado: 'falhou', erro: 'Erro interno' })
    trocar = null
    expect((await publicar()).status).toBe(201)
  })
  test('canal que não responde à leitura não recebe publicação e não atrapalha os outros', async () => {
    trocar = (c, a) => (c.id === LOJA ? { ...a, ler: async () => { throw new FalhaCanal('transitoria', 'sem resposta') } } : a)
    const { dados } = await publicar()
    expect(dados.canais.find((c) => c.canalId === LOJA)).toMatchObject({ nota: 'sem resposta', publicado: 0, chamadas: 0 })
    expect(dados.canais.find((c) => c.canalId === MERCADAO)!.publicado).toBeGreaterThan(0)
  })
  test('falhas seguidas pausam o canal por 30 minutos', async () => {
    db.run('UPDATE remoto SET quantidade = quantidade + 1 WHERE canal_id = ?', LOJA)
    trocar = (c, a) => (c.id === LOJA ? { ...a, publicar: async () => { throw new FalhaCanal('transitoria', 'caiu') } } : a)
    await publicar()
    trocar = null
    expect((await celula(LOJA, 'MOE-MAN')).anuncio!.causa).toBe('canal_pausado')
    agora += 30 * 60_000
    expect((await celula(LOJA, 'MOE-MAN')).anuncio!.decisao.acao).toBe('publicar')
  })
  test('gravou mas a resposta se perdeu: a repetição não duplica nada', async () => {
    let primeira = true
    trocar = (c, a) => (c.id === LOJA ? { ...a, publicar: async (s, q) => { await a.publicar(s, q); if (primeira) { primeira = false; throw new FalhaCanal('transitoria', 'Tempo esgotado') } } } : a)
    const { dados } = await publicar()
    expect(dados.canais.find((c) => c.canalId === LOJA)).toMatchObject({ falhou: 0 })
    expect(remoto(LOJA, 'PRE-600')).toBe((await celula(LOJA, 'PRE-600')).anuncio!.esperado)
  })
  test('pedido que entra durante o ciclo já vale para o canal seguinte', async () => {
    trocar = (c, a) => (c.id === MERCADAO ? { ...a, ler: async () => { db.run("INSERT INTO reserva (produto_id, quantidade, pedido, criada_em) VALUES (?, 10, 'X', ?)", id('JAR-600'), new Date(agora).toISOString()); return a.ler() } } : a)
    const antes = (await celula(MERCADAO, 'JAR-600')).anuncio!.esperado
    await publicar()
    expect(remoto(MERCADAO, 'JAR-600')).toBe(antes - 6)
  })
  test('o limite de chamadas do canal adia o resto', async () => {
    db.run('UPDATE canal SET chamadas_max = 1 WHERE id = ?', LOJA)
    const { dados } = await publicar()
    expect(dados.canais.find((c) => c.canalId === LOJA)).toMatchObject({ chamadas: 1, publicado: 1, adiado: 1, nota: 'Limite do ciclo atingido' })
  })
  test('automático só roda ligado e no intervalo', async () => {
    expect(await rodarSeDevido(db, meios)).toBeNull()
    await pedir('/api/config', 'PUT', { automatico: true, intervaloMin: 15 })
    expect(await rodarSeDevido(db, meios)).toBeNull()
    agora += 11 * 60_000
    expect(await rodarSeDevido(db, meios)).toBeGreaterThan(0)
    expect(await rodarSeDevido(db, meios)).toBeNull()
  })
  test('fonte parada segura só os produtos dela; religada, libera', async () => {
    expect((await celula(LOJA, 'CAN-300')).anuncio!.causa).toBe('fonte_velha')
    await pedir('/api/fontes/2', 'PATCH', { parada: false })
    await publicar()
    expect(remoto(LOJA, 'CAN-300')).toBe((await celula(LOJA, 'CAN-300')).anuncio!.esperado)
  })
})

describe('liberação', () => {
  test('a queda liberada sai no próximo ciclo e a liberação é gasta', async () => {
    const { esperado } = (await celula(LOJA, 'FLT-102')).anuncio!
    const corpo = { itens: [{ canalId: LOJA, produtoId: id('FLT-102'), esperado }] }
    expect((await pedir('/api/liberacoes', 'POST', corpo)).status).toBe(200)
    await publicar()
    expect(remoto(LOJA, 'FLT-102')).toBe(esperado)
    expect(db.all('SELECT * FROM liberacao')).toEqual([])
    expect((await pedir('/api/liberacoes', 'POST', corpo)).status).toBe(409)
  })
  test('número que mudou desde a tela é recusado, e o lote inteiro volta', async () => {
    const { dados } = await pedir<Divergencia[]>('/api/divergencias')
    const [a, b] = dados.filter((d) => d.liberavel)
    const r = await pedir('/api/liberacoes', 'POST', { itens: [a!, { ...b!, esperado: b!.esperado + 1 }].map(({ canalId, produtoId, esperado }) => ({ canalId, produtoId, esperado })) })
    expect(r.status).toBe(409)
    expect(db.all('SELECT * FROM liberacao')).toEqual([])
  })
  test('vence em 24 horas', async () => {
    const { esperado } = (await celula(LOJA, 'FLT-102')).anuncio!
    await pedir('/api/liberacoes', 'POST', { itens: [{ canalId: LOJA, produtoId: id('FLT-102'), esperado }] })
    expect((await celula(LOJA, 'FLT-102')).anuncio!.decisao.acao).toBe('publicar')
    agora += 24 * 3_600_000
    expect((await celula(LOJA, 'FLT-102')).anuncio!.causa).toBe('queda_brusca')
  })
})

describe('estoque', () => {
  test('reserva de kit baixa os componentes', async () => {
    const f = () => ['BAL-TIM', 'CHA-BIC', 'MOE-MAN'].map((s) => db.get<{ f: number }>('SELECT fisico AS f FROM produto WHERE sku = ?', s)!.f)
    const antes = f()
    const { status, dados } = await pedir<{ id: number }>('/api/reservas', 'POST', { produtoId: id('KIT-BARISTA'), quantidade: 2, pedido: 'T-1', canalId: null })
    expect(status).toBe(201)
    expect((await pedir(`/api/reservas/${dados.id}/baixar`, 'POST')).status).toBe(200)
    expect(f()).toEqual(antes.map((x) => x - 2))
    expect((await pedir(`/api/reservas/${dados.id}/cancelar`, 'POST')).status).toBe(409)
  })
  test('baixa sem estoque em um componente não mexe em nenhum', async () => {
    const { dados } = await pedir<{ id: number }>('/api/reservas', 'POST', { produtoId: id('KIT-BARISTA'), quantidade: 2, pedido: 'T-2', canalId: null })
    db.run("UPDATE produto SET fisico = 1 WHERE sku = 'MOE-MAN'")
    const antes = db.all('SELECT id, fisico FROM produto')
    const r = await pedir(`/api/reservas/${dados.id}/baixar`, 'POST')
    expect(r).toMatchObject({ status: 409, dados: { erro: 'Falta estoque de Moedor manual' } })
    expect(db.all('SELECT id, fisico FROM produto')).toEqual(antes)
  })
  test('pedido manual não passa do livre; venda do canal entra e vira falta', async () => {
    const corpo = { produtoId: id('MOE-ELE'), quantidade: 500, pedido: 'T-3', canalId: null as number | null }
    expect((await pedir('/api/reservas', 'POST', corpo)).status).toBe(409)
    expect((await pedir('/api/reservas', 'POST', { ...corpo, canalId: LOJA })).status).toBe(201)
    expect(remoto(LOJA, 'MOE-ELE')).toBe(0)
    expect((await celula(LOJA, 'MOE-ELE')).saldo.falta).toBeGreaterThan(0)
    expect((await pedir('/api/reservas', 'POST', { ...corpo, canalId: PRACA })).status).toBe(409)
  })
  test('venda do canal não é confundida com edição por fora', async () => {
    await publicar()
    await pedir('/api/reservas', 'POST', { produtoId: id('MOE-MAN'), quantidade: 1, pedido: 'T-5', canalId: MERCADAO })
    await pedir('/api/ciclos', 'POST', { tipo: 'conferencia' })
    const a = (await celula(MERCADAO, 'MOE-MAN')).anuncio!
    expect(a.noCanal).toBe(a.publicado)
    expect(a.causa).not.toBe('mudou_no_canal')
  })
  test('contagem com saldo desatualizado é recusada', async () => {
    const url = `/api/produtos/${id('MOE-MAN')}/contagem`
    const { f } = db.get<{ f: number }>("SELECT fisico AS f FROM produto WHERE sku = 'MOE-MAN'")!
    expect((await pedir(url, 'POST', { fisico: 5, visto: f + 1, motivo: 'Contagem' })).status).toBe(409)
    expect((await pedir(url, 'POST', { fisico: 5, visto: f, motivo: 'Contagem' })).status).toBe(204)
    expect((await pedir<{ delta: number; saldo: number }[]>(`/api/produtos/${id('MOE-MAN')}/movimentos`)).dados[0]).toMatchObject({ delta: 5 - f, saldo: 5 })
    expect((await pedir(`/api/produtos/${id('KIT-COADO')}/contagem`, 'POST', { fisico: 5, visto: 0, motivo: 'x' })).status).toBe(422)
  })
  test('cadastra produto e kit, e recusa os inválidos', async () => {
    const novo = { tipo: 'simples', sku: 'tst-1', nome: 'Teste', seguranca: 0, fisico: 8, fonteId: 1 }
    const { status, dados } = await pedir<{ id: number }>('/api/produtos', 'POST', novo)
    expect(status).toBe(201)
    expect((await pedir('/api/produtos', 'POST', novo)).status).toBe(409)
    const kit = { tipo: 'kit', sku: 'TST-KIT', nome: 'Kit teste', seguranca: 0, componentes: [{ id: dados.id, quantidade: 3 }] }
    expect((await pedir('/api/produtos', 'POST', { ...kit, componentes: [{ id: id('KIT-COADO'), quantidade: 1 }] })).status).toBe(422)
    expect(db.get("SELECT 1 FROM produto WHERE sku = 'TST-KIT'")).toBeUndefined()
    expect((await pedir('/api/produtos', 'POST', { ...kit, componentes: [] })).status).toBe(400)
    expect((await pedir('/api/produtos', 'POST', kit)).status).toBe(201)
    expect((await pedir('/api/celulas/1/' + id('TST-KIT') + '/anuncio', 'POST')).status).toBe(204)
    await publicar()
    expect(remoto(LOJA, 'TST-KIT')).toBe(2)
  })
  test('kit com reserva aberta não muda de composição', async () => {
    const kit = id('KIT-PRENSA')
    await pedir('/api/reservas', 'POST', { produtoId: kit, quantidade: 1, pedido: 'T-4', canalId: null })
    expect((await pedir(`/api/produtos/${kit}`, 'PUT', { nome: 'Kit prensa', seguranca: 1, componentes: [{ id: id('PRE-600'), quantidade: 2 }] })).status).toBe(409)
    const iguais = [{ id: id('PRE-600'), quantidade: 1 }, { id: id('CAF-FIL-250'), quantidade: 1 }]
    expect((await pedir(`/api/produtos/${kit}`, 'PUT', { nome: 'Kit prensa', seguranca: 1, componentes: iguais })).status).toBe(204)
  })
})

describe('canais e regras', () => {
  test('fatia e teto do anúncio valem sobre o canal', async () => {
    const url = `/api/celulas/${LOJA}/${id('CAF-ESP-250')}/regra`
    await pedir(url, 'PUT', { fatiaPct: 50, teto: 7 })
    expect((await celula(LOJA, 'CAF-ESP-250')).anuncio!.esperado).toBe(7)
    expect((await pedir(url, 'PUT', { fatiaPct: 101, teto: null })).status).toBe(400)
  })
  test('ajusta, pausa, retoma e desliga', async () => {
    const [loja] = (await pedir<Canal[]>('/api/canais')).dados
    expect((await pedir<Canal>(`/api/canais/${LOJA}`, 'PUT', { ...loja, seguranca: 4 })).dados.seguranca).toBe(4)
    await pedir(`/api/canais/${LOJA}/pausa`, 'POST', { motivo: 'Inventário', minutos: null })
    expect((await celula(LOJA, 'FLT-102')).anuncio!.causa).toBe('canal_pausado')
    await pedir(`/api/canais/${LOJA}/pausa`, 'DELETE')
    expect((await celula(LOJA, 'FLT-102')).anuncio!.causa).toBe('queda_brusca')
    await pedir(`/api/canais/${LOJA}`, 'PUT', { ...loja, modo: 'desligado' })
    expect((await pedir<Divergencia[]>('/api/divergencias')).dados.some((d) => d.canalId === LOJA)).toBe(false)
  })
  test('a prévia mede o efeito dos freios sem gravar', async () => {
    const p = { seguranca: 1, fatiaPct: 40, quedaPct: 60, quedaMinimo: 10, zerosPct: 20, zerosMinimo: 3 }
    const { dados } = await pedir<{ zeros: number }>(`/api/canais/${VITRINE}/previa`, 'POST', p)
    expect(dados.zeros).toBe(0)
    expect((await pedir<{ zeros: number }>(`/api/canais/${VITRINE}/previa`, 'POST', { ...p, seguranca: 15 })).dados.zeros).toBeGreaterThan(3)
    expect((await celula(VITRINE, 'CHA-BIC')).anuncio!.causa).toBe('muitos_zeros')
  })
  test('canal fora do ar volta a responder quando o simulador é religado', async () => {
    agora += 40 * 60_000
    expect((await publicar()).dados.canais.find((c) => c.canalId === BALAIO)!.nota).toBe('Canal fora do ar')
    await pedir(`/api/canais/${BALAIO}/simulador`, 'PUT', { falhaPct: 0, rajada: 5, fora: false })
    expect((await publicar()).dados.canais.find((c) => c.canalId === BALAIO)!.publicado).toBeGreaterThan(0)
  })
  test('erros de rota e de entrada', async () => {
    expect((await pedir('/api/celulas/99/1')).status).toBe(404)
    expect((await pedir('/api/celulas/x/1')).status).toBe(400)
    expect((await pedir('/api/ciclos/9999')).status).toBe(404)
    expect((await pedir('/api/ciclos', 'POST', { tipo: 'outro' })).status).toBe(400)
    expect((await pedir('/api/nada')).status).toBe(404)
    expect((await pedir(`/api/celulas/${VITRINE}/${id('FLT-103')}/remoto`, 'PUT', { quantidade: 1 })).status).toBe(404)
    expect((await app.request('/api/ciclos', { method: 'POST', body: '{' })).status).toBe(400)
  })
})
