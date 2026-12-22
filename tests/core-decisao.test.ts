import { describe, expect, test } from 'vitest'
import { causaDaDivergencia, cicloDevido, decidir, ordenarEnvio, type CanalDecisao, type Decisao, type ItemDecisao } from '../src/core/decisao.ts'

const AGORA = 1_000_000_000
const MIN = 60_000
const canal = (x: Partial<CanalDecisao> = {}, freios: Partial<CanalDecisao['freios']> = {}): CanalDecisao => ({
  modo: 'ativo', pausa: null, freios: { fonteVelhaMin: 30, quedaPct: 60, quedaMinimo: 10, zerosPct: 20, zerosMinimo: 3, ...freios }, ...x,
})
const item = (noCanal: number | null, esperado: number, x: Partial<ItemDecisao> = {}): ItemDecisao => ({ id: 1, noCanal, esperado, publicado: null, fonteLidaEm: AGORA, piso: null, ...x })
const um = (i: ItemDecisao, c = canal()) => { const d = decidir(c, [i], AGORA)[0]!; return d.motivo ?? d.acao }
const varios = (n: number, i: ItemDecisao) => Array.from({ length: n }, () => i)
const resumo = (d: Decisao[]) => d.map((x) => x.motivo ?? x.acao)

describe('modo e pausa', () => {
  test('igual não chama o canal; diferente publica ou simula conforme o modo', () => {
    expect(um(item(5, 5))).toBe('manter')
    expect(um(item(5, 6))).toBe('publicar')
    expect(um(item(5, 6), canal({ modo: 'simulacao' }))).toBe('simular')
  })
  test('desligado vence pausa e os demais freios', () => {
    expect(um(item(null, 6), canal({ modo: 'desligado', pausa: { motivo: 'x', ate: null } }))).toBe('canal_desligado')
  })
  test('pausa sem prazo segura sempre; com prazo, até o instante marcado', () => {
    expect(um(item(5, 6), canal({ pausa: { motivo: 'x', ate: null } }))).toBe('canal_pausado')
    expect(um(item(5, 6), canal({ pausa: { motivo: 'x', ate: AGORA + 1 } }))).toBe('canal_pausado')
    expect(um(item(5, 6), canal({ pausa: { motivo: 'x', ate: AGORA } }))).toBe('publicar')
  })
  test('simulação passa pelos mesmos freios', () => {
    expect(um(item(100, 10), canal({ modo: 'simulacao' }))).toBe('queda_brusca')
  })
})

describe('leituras', () => {
  test('sem ler o canal não publica às cegas', () => expect(um(item(null, 6))).toBe('sem_leitura'))
  test('o limite de idade é inclusivo', () => {
    expect(um(item(5, 6, { fonteLidaEm: AGORA - 30 * MIN }))).toBe('publicar')
    expect(um(item(5, 6, { fonteLidaEm: AGORA - 30 * MIN - 1 }))).toBe('fonte_velha')
    expect(um(item(5, 6, { fonteLidaEm: null }))).toBe('fonte_velha')
  })
  test('leitura velha não confirma nem número igual', () => {
    expect(um(item(5, 5, { fonteLidaEm: 0 }))).toBe('fonte_velha')
  })
  test('tolera relógio pouco adiantado, recusa leitura do futuro', () => {
    expect(um(item(5, 6, { fonteLidaEm: AGORA + 2 * MIN }))).toBe('publicar')
    expect(um(item(5, 6, { fonteLidaEm: AGORA + 2 * MIN + 1 }))).toBe('fonte_futura')
  })
  test('liberação não passa por cima de leitura velha', () => {
    expect(um(item(100, 5, { piso: 0, fonteLidaEm: 0 }))).toBe('fonte_velha')
  })
})

describe('queda brusca', () => {
  test('segura a partir do percentual exato', () => {
    expect(um(item(100, 41))).toBe('publicar')
    expect(um(item(100, 40))).toBe('queda_brusca')
  })
  test('poucas unidades não são julgadas', () => {
    expect(um(item(9, 1))).toBe('publicar')
    expect(um(item(10, 1))).toBe('queda_brusca')
  })
  test('anúncio inflado por fora é corrigido: a queda conta do que nós publicamos', () => {
    expect(um(item(99, 12, { publicado: 12 }))).toBe('publicar')
    expect(um(item(99, 12, { publicado: 80 }))).toBe('queda_brusca')
    expect(um(item(20, 12, { publicado: 80 }))).toBe('publicar')
  })
  test('alta nunca é segurada', () => expect(um(item(1, 5000))).toBe('publicar'))
  test('a liberação vale até o piso, não abaixo dele', () => {
    expect(um(item(100, 10, { piso: 10 }))).toBe('publicar')
    expect(um(item(100, 12, { piso: 10 }))).toBe('publicar')
    expect(um(item(100, 9, { piso: 10 }))).toBe('queda_brusca')
  })
})

describe('muitos zeros', () => {
  test('segura só os zeros; o resto do ciclo segue', () => {
    const d = resumo(decidir(canal(), [...varios(4, item(5, 0)), item(5, 4), item(5, 5)], AGORA))
    expect(d).toEqual(['muitos_zeros', 'muitos_zeros', 'muitos_zeros', 'muitos_zeros', 'publicar', 'manter'])
  })
  test('até o mínimo de zeros passa, mesmo que seja o canal inteiro', () => {
    expect(resumo(decidir(canal(), varios(3, item(5, 0)), AGORA))).toEqual(['publicar', 'publicar', 'publicar'])
  })
  test('compara com os anúncios que tinham saldo: quem já era zero não dilui', () => {
    const quatro = varios(4, item(5, 0))
    expect(resumo(decidir(canal(), [...quatro, ...varios(16, item(5, 5))], AGORA))[0]).toBe('publicar')
    expect(resumo(decidir(canal(), [...quatro, ...varios(15, item(5, 5)), ...varios(50, item(0, 0))], AGORA))[0]).toBe('muitos_zeros')
  })
  test('zero com queda alta conta e aparece como muitos zeros', () => {
    expect(resumo(decidir(canal(), varios(4, item(50, 0)), AGORA))).toEqual(varios(4, item(0, 0)).map(() => 'muitos_zeros'))
  })
  test('zero de leitura velha ou já liberado sai da conta', () => {
    const d = resumo(decidir(canal(), [...varios(3, item(5, 0)), item(5, 0, { fonteLidaEm: 0 }), item(5, 0, { piso: 0 })], AGORA))
    expect(d).toEqual(['publicar', 'publicar', 'publicar', 'fonte_velha', 'publicar'])
  })
  test('zero que já era nosso e foi mudado por fora volta a zero', () => {
    expect(resumo(decidir(canal(), varios(6, item(5, 0, { publicado: 0 })), AGORA))).toEqual(varios(6, item(0, 0)).map(() => 'publicar'))
  })
  test('lista vazia não quebra', () => expect(decidir(canal(), [], AGORA)).toEqual([]))
})

test('a fila manda zeros, depois quedas, depois altas, as maiores primeiro, sem mexer na entrada', () => {
  const i = [{ noCanal: 1, esperado: 9 }, { noCanal: 9, esperado: 8 }, { noCanal: 2, esperado: 0 }, { noCanal: 9, esperado: 4 }, { noCanal: 7, esperado: 0 }]
  const copia = structuredClone(i)
  expect(ordenarEnvio(i).map((x) => `${x.noCanal}>${x.esperado}`)).toEqual(['7>0', '2>0', '9>4', '9>8', '1>9'])
  expect(i).toEqual(copia)
})

describe('causa da divergência', () => {
  const publicar: Decisao = { acao: 'publicar', motivo: null }
  const base = { noCanal: 5, publicado: 5, esperado: 7, decisao: publicar, ultimo: 'igual' as const }
  test.each([
    ['sem diferença', { noCanal: 7 }, null], ['canal não lido', { noCanal: null }, null], ['só falta o ciclo', {}, 'aguardando'],
    ['canal editado por fora', { publicado: 9 }, 'mudou_no_canal'], ['nunca publicamos', { publicado: null }, 'aguardando'],
    ['envio falhou', { ultimo: 'falhou' as const, publicado: 9 }, 'falha_envio'], ['ficou para depois', { ultimo: 'adiado' as const }, 'adiado'],
    ['freio', { decisao: { acao: 'segurar', motivo: 'queda_brusca' } as Decisao }, 'queda_brusca'], ['simulação', { decisao: { acao: 'simular', motivo: null } as Decisao }, 'simulacao'],
  ])('%s', (_, mudanca, causa) => expect(causaDaDivergencia({ ...base, ...mudanca })).toBe(causa))
})

test('ciclo automático respeita chave e intervalo', () => {
  const cfg = { automatico: true, intervaloMin: 15 }
  expect(cicloDevido(cfg, null, AGORA)).toBe(true)
  expect(cicloDevido(cfg, AGORA - 15 * MIN, AGORA)).toBe(true)
  expect(cicloDevido(cfg, AGORA - 15 * MIN + 1, AGORA)).toBe(false)
  expect(cicloDevido({ ...cfg, automatico: false }, null, AGORA)).toBe(false)
})
