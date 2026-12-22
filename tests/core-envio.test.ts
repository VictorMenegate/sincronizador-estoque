import { describe, expect, test } from 'vitest'
import { enviar, esperaDaTentativa, FalhaCanal, type Politica } from '../src/core/envio.ts'

const POL: Politica = { tentativas: 3, chamadasMax: 100, esperaBaseMs: 100, esperaTetoMs: 1000, esperaTotalMs: 10_000, falhasSeguidas: 2 }
const fila = (...skus: string[]) => skus.map((sku) => ({ sku, quantidade: 1 }))
/** Roteiro por SKU: cada chamada consome uma resposta; acabou, dá certo. */
function cenario(roteiro: Record<string, Error[]>, p: Partial<Politica> = {}, conferir?: () => void) {
  const chamadas: string[] = [], esperas: number[] = []
  const rodar = (...skus: string[]) => enviar(fila(...skus), {
    async publicar(sku) { chamadas.push(sku); const e = roteiro[sku]?.shift(); if (e) throw e },
  }, { ...POL, ...p }, { esperar: async (ms) => { esperas.push(ms) }, sorteio: () => 1, ...(conferir ? { conferir } : {}) })
  return { rodar, chamadas, esperas }
}
const cai = () => new FalhaCanal('transitoria', 'caiu')
const resultados = (r: Awaited<ReturnType<typeof enviar>>) => r.itens.map((i) => i.resultado)

describe('nova tentativa', () => {
  test('falha passageira espera cada vez mais e publica', async () => {
    const c = cenario({ a: [cai(), cai()] })
    const r = await c.rodar('a', 'b')
    expect(r.itens).toEqual([{ sku: 'a', resultado: 'publicado', tentativas: 3, erro: null }, { sku: 'b', resultado: 'publicado', tentativas: 1, erro: null }])
    expect(c.esperas).toEqual([100, 200])
    expect(r).toMatchObject({ chamadas: 4, esperaMs: 300, instavel: false })
  })
  test('esgota as tentativas e segue para o próximo', async () => {
    const r = await cenario({ a: [cai(), cai(), cai()] }).rodar('a', 'b')
    expect(resultados(r)).toEqual(['falhou', 'publicado'])
    expect(r.itens[0]).toMatchObject({ tentativas: 3, erro: 'caiu' })
  })
  test('recusa definitiva não repete nem conta como instabilidade', async () => {
    const nao = () => new FalhaCanal('definitiva', 'fechado')
    const c = cenario({ a: [nao()], b: [nao()], d: [nao()] })
    const r = await c.rodar('a', 'b', 'd', 'e')
    expect(resultados(r)).toEqual(['falhou', 'falhou', 'falhou', 'publicado'])
    expect(c.chamadas).toHaveLength(4)
    expect(r.instavel).toBe(false)
  })
  test('erro que não é do canal sobe', async () => {
    await expect(cenario({ a: [new TypeError('bug')] }).rodar('a')).rejects.toThrow('bug')
  })
  test('a espera tem teto e sorteio só na metade de cima', () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => esperaDaTentativa(n, POL, 1))).toEqual([100, 200, 400, 800, 1000, 1000])
    expect(esperaDaTentativa(1, POL, 0)).toBe(50)
  })
})

describe('limites', () => {
  test('obedece ao tempo pedido pelo canal quando é maior', async () => {
    const c = cenario({ a: [new FalhaCanal('limite', 'devagar', 700)] })
    await c.rodar('a')
    expect(c.esperas).toEqual([700])
  })
  test('repetição gasta do mesmo limite de chamadas; o resto fica adiado', async () => {
    const c = cenario({ a: [cai()] }, { chamadasMax: 3 })
    expect(resultados(await c.rodar('a', 'b', 'd', 'e'))).toEqual(['publicado', 'publicado', 'adiado', 'adiado'])
    expect(c.chamadas).toEqual(['a', 'a', 'b'])
  })
  test('limite no meio das tentativas deixa o item adiado, não falho', async () => {
    const r = await cenario({ a: [cai(), cai()] }, { chamadasMax: 1 }).rodar('a')
    expect(r.itens[0]).toMatchObject({ resultado: 'adiado', tentativas: 1, erro: 'caiu' })
  })
  test('não espera além do total do ciclo', async () => {
    const c = cenario({ a: [new FalhaCanal('limite', 'devagar', 60_000)] })
    expect(resultados(await c.rodar('a', 'b'))).toEqual(['adiado', 'adiado'])
    expect(c.esperas).toEqual([])
  })
})

describe('canal instável', () => {
  const tres = () => [cai(), cai(), cai()]
  test('falhas seguidas param o canal', async () => {
    const c = cenario({ a: tres(), b: tres() })
    const r = await c.rodar('a', 'b', 'd', 'e')
    expect(r.instavel).toBe(true)
    expect(resultados(r)).toEqual(['falhou', 'falhou', 'adiado', 'adiado'])
    expect(c.chamadas).not.toContain('d')
  })
  test('um sucesso no meio zera a contagem', async () => {
    const r = await cenario({ a: tres(), d: tres() }).rodar('a', 'b', 'd', 'e')
    expect(r.instavel).toBe(false)
    expect(resultados(r)).toEqual(['falhou', 'publicado', 'falhou', 'publicado'])
  })
})

test('sem a trava, para antes da próxima chamada', async () => {
  let n = 0
  const c = cenario({}, {}, () => { if (++n > 1) throw new Error('perdeu a trava') })
  await expect(c.rodar('a', 'b')).rejects.toThrow('perdeu a trava')
  expect(c.chamadas).toEqual(['a'])
})
