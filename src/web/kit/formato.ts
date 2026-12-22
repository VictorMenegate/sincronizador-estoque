const real = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const inteiro = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
/** Dinheiro trafega sempre em centavos inteiros. */
export const dinheiro = (centavos: number) => real.format(centavos / 100)
export const numero = (n: number) => inteiro.format(n)
export const pct = (fracao: number, casas = 1) =>
  new Intl.NumberFormat('pt-BR', { style: 'percent', minimumFractionDigits: casas, maximumFractionDigits: casas }).format(fracao)
/** Aceita AAAA-MM-DD ou ISO completo, sem deslocar o dia pelo fuso. */
export const data = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
export const dataHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
/** Texto digitado ("1.234,56") para centavos; null se não for número. */
export function centavos(texto: string): number | null {
  const t = texto.trim().replace(/^R\$\s*/, '')
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) return null
  return Math.round(Number(t.replaceAll('.', '').replace(',', '.')) * 100)
}
