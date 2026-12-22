import { describe, expect, test } from 'vitest'
import { calcularSaldos, esperadoNoCanal, reservadoPorProduto, type Produto } from '../src/core/disponivel.ts'

const simples = (id: number, fisico: number, extra: Partial<Produto> = {}): Produto => ({ id, tipo: 'simples', fisico, seguranca: 0, lidoEm: 1000, componentes: [], ...extra })
const kit = (id: number, componentes: [number, number][], extra: Partial<Produto> = {}): Produto =>
  ({ id, tipo: 'kit', fisico: 0, seguranca: 0, lidoEm: null, componentes: componentes.map(([c, quantidade]) => ({ id: c, quantidade })), ...extra })
const saldo = (produtos: Produto[], id: number, reservas: [number, number][] = []) =>
  calcularSaldos(produtos, reservas.map(([produtoId, quantidade]) => ({ produtoId, quantidade }))).get(id)!

describe('produto simples', () => {
  test('desconta reserva e segurança', () => {
    expect(saldo([simples(1, 20, { seguranca: 3 })], 1, [[1, 4], [1, 1]])).toMatchObject({ reservado: 5, livre: 15, vendavel: 12, falta: 0 })
  })
  test('segurança maior que o livre não fica negativa', () => {
    expect(saldo([simples(1, 2, { seguranca: 5 })], 1)).toMatchObject({ livre: 2, vendavel: 0 })
  })
  test('reserva acima do físico vira falta', () => {
    expect(saldo([simples(1, 3)], 1, [[1, 5]])).toMatchObject({ livre: 0, vendavel: 0, falta: 2 })
  })
  test('reserva de produto desconhecido é ignorada', () => {
    expect(reservadoPorProduto([simples(1, 3)], [{ produtoId: 9, quantidade: 1 }]).size).toBe(0)
  })
})

describe('kit', () => {
  test('vale o componente mais escasso, considerando a quantidade por kit', () => {
    const p = [simples(1, 10), simples(2, 9), kit(3, [[1, 1], [2, 4]])]
    expect(saldo(p, 3)).toMatchObject({ vendavel: 2, limitante: 2 })
  })
  test('reserva de kit consome os componentes e reduz os outros kits', () => {
    const p = [simples(1, 10), simples(2, 10), kit(3, [[1, 2]]), kit(4, [[1, 1], [2, 1]])]
    const s = calcularSaldos(p, [{ produtoId: 3, quantidade: 3 }])
    expect([1, 2, 3, 4].map((id) => s.get(id)!.vendavel)).toEqual([4, 10, 2, 4])
  })
  test('não vende a unidade guardada na segurança do componente', () => {
    expect(saldo([simples(1, 5, { seguranca: 2 }), kit(2, [[1, 1]])], 2).vendavel).toBe(3)
  })
  test('tem segurança própria', () => {
    expect(saldo([simples(1, 5), kit(2, [[1, 1]], { seguranca: 2 })], 2).vendavel).toBe(3)
  })
  test('a leitura é a mais antiga; sem leitura em um componente, o kit não tem', () => {
    const p = [simples(1, 5, { lidoEm: 900 }), simples(2, 5, { lidoEm: 100 }), simples(3, 5, { lidoEm: null })]
    expect(saldo([...p, kit(4, [[1, 1], [2, 1]])], 4).lidoEm).toBe(100)
    expect(saldo([...p, kit(4, [[3, 1], [2, 1]])], 4).lidoEm).toBeNull()
  })
  test('sem componentes, ou com componente que sumiu, não existe para vender', () => {
    expect(saldo([kit(1, [])], 1).vendavel).toBe(0)
    expect(saldo([simples(2, 5), kit(1, [[2, 1], [9, 1]])], 1)).toMatchObject({ vendavel: 0, limitante: 9 })
  })
})

describe('esperado no canal', () => {
  const r = { seguranca: 0, fatiaPct: 100, teto: null }
  test('canal sem regra mostra tudo e não lista passo', () => {
    expect(esperadoNoCanal(12, r)).toEqual({ valor: 12, passos: [] })
  })
  test('segurança, fatia e teto, nesta ordem', () => {
    const e = esperadoNoCanal(50, { seguranca: 5, fatiaPct: 50, teto: 20 })
    expect(e.valor).toBe(20)
    expect(e.passos.map((p) => [p.efeito, p.saldo])).toEqual([[-5, 45], [-23, 22], [-2, 20]])
  })
  test('a fatia arredonda para baixo: a última unidade some do canal parcial', () => {
    expect(esperadoNoCanal(1, { ...r, fatiaPct: 99 }).valor).toBe(0)
  })
  test('fatias que somam 100% nunca passam do vendável', () => {
    for (let v = 0; v <= 200; v++) for (const f of [[60, 40], [33, 33, 34], [1, 99]]) {
      expect(f.reduce((s, fatiaPct) => s + esperadoNoCanal(v, { ...r, fatiaPct }).valor, 0)).toBeLessThanOrEqual(v)
    }
  })
  test('teto zero esconde; teto acima do saldo não aparece na conta', () => {
    expect(esperadoNoCanal(5, { ...r, teto: 0 }).valor).toBe(0)
    expect(esperadoNoCanal(5, { ...r, teto: 5 }).passos).toEqual([])
  })
  test('os passos sempre explicam o valor', () => {
    for (let v = 0; v < 60; v++) {
      const e = esperadoNoCanal(v, { seguranca: 7, fatiaPct: 35, teto: 9 })
      expect(e.passos.reduce((s, p) => s + p.efeito, v)).toBe(e.valor)
    }
  })
})
