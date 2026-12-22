/** Envio com nova tentativa, limite de chamadas e parada quando o canal está instável. */
export type TipoFalha = 'transitoria' | 'limite' | 'definitiva'
export class FalhaCanal extends Error {
  tipo: TipoFalha
  aguardarMs: number
  constructor(tipo: TipoFalha, mensagem: string, aguardarMs = 0) {
    super(mensagem)
    this.tipo = tipo
    this.aguardarMs = aguardarMs
  }
}
export interface AdaptadorCanal {
  ler(): Promise<Map<string, number>>
  /** Grava o valor absoluto. Repetir o mesmo envio não muda o resultado. */
  publicar(sku: string, quantidade: number): Promise<void>
}
export interface Politica {
  tentativas: number
  /** Total de chamadas no ciclo, contando as repetidas. */
  chamadasMax: number
  esperaBaseMs: number
  esperaTetoMs: number
  /** Soma das esperas no ciclo. */
  esperaTotalMs: number
  /** Itens seguidos que esgotaram as tentativas até desistir do canal. */
  falhasSeguidas: number
}
export interface Meios {
  esperar(ms: number): Promise<void>
  /** Número em [0, 1). */
  sorteio(): number
  /** Chamado antes de cada chamada ao canal; lança se este ciclo perdeu a trava. */
  conferir?(): void
}
export interface Enviado { sku: string; resultado: 'publicado' | 'falhou' | 'adiado'; tentativas: number; erro: string | null }
export interface Relatorio { itens: Enviado[]; chamadas: number; esperaMs: number; instavel: boolean }

/** Exponencial com sorteio na metade de cima, para clientes que falharam juntos não voltarem juntos. */
export function esperaDaTentativa(n: number, p: Pick<Politica, 'esperaBaseMs' | 'esperaTetoMs'>, sorteio: number) {
  const cheia = Math.min(p.esperaTetoMs, p.esperaBaseMs * 2 ** (n - 1))
  return Math.round(cheia / 2 + (cheia / 2) * sorteio)
}

export async function enviar(
  itens: { sku: string; quantidade: number }[], canal: Pick<AdaptadorCanal, 'publicar'>, p: Politica, m: Meios,
): Promise<Relatorio> {
  const r: Relatorio = { itens: [], chamadas: 0, esperaMs: 0, instavel: false }
  let seguidas = 0
  let parou = false
  for (const { sku, quantidade } of itens) {
    const item: Enviado = { sku, resultado: 'adiado', tentativas: 0, erro: null }
    r.itens.push(item)
    while (!parou) {
      if (r.chamadas >= p.chamadasMax) { parou = true; break }
      m.conferir?.()
      r.chamadas++
      item.tentativas++
      try {
        await canal.publicar(sku, quantidade)
        item.resultado = 'publicado'
        item.erro = null
        seguidas = 0
        break
      } catch (e) {
        if (!(e instanceof FalhaCanal)) throw e
        item.erro = e.message
        // Recusa do anúncio é resposta do canal: ele está de pé, então não conta como instabilidade.
        if (e.tipo === 'definitiva') { item.resultado = 'falhou'; seguidas = 0; break }
        if (item.tentativas >= p.tentativas) {
          item.resultado = 'falhou'
          if (++seguidas >= p.falhasSeguidas) { r.instavel = true; parou = true }
          break
        }
        const espera = Math.max(e.aguardarMs, esperaDaTentativa(item.tentativas, p, m.sorteio()))
        if (r.esperaMs + espera > p.esperaTotalMs) { parou = true; break }
        r.esperaMs += espera
        await m.esperar(espera)
      }
    }
  }
  return r
}
