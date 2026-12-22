import { FalhaCanal, type AdaptadorCanal } from '../core/envio.ts'
import type { Db } from './db.ts'
import type { Canal } from './repo.ts'

/** Canal de mentira: guarda o próprio estoque em `remoto`, falha, limita rajadas e às vezes grava sem responder. */
export function canalSimulado(db: Db, canal: Canal, sorteio: () => number): AdaptadorCanal {
  let naRajada = 0
  const { falhaPct, rajada, fora } = canal.simulador
  return {
    async ler() {
      if (fora) throw new FalhaCanal('transitoria', 'Canal fora do ar')
      return new Map(db.all<{ sku: string; quantidade: number }>(
        'SELECT p.sku, r.quantidade FROM remoto r JOIN produto p ON p.id = r.produto_id WHERE r.canal_id = ?', canal.id,
      ).map((l) => [l.sku, l.quantidade]))
    },
    async publicar(sku, quantidade) {
      if (fora) throw new FalhaCanal('transitoria', 'Canal fora do ar')
      if (naRajada >= rajada) { naRajada = 0; throw new FalhaCanal('limite', 'Limite de chamadas do canal', 300) }
      naRajada++
      const falha = sorteio() * 100 < falhaPct
      const gravou = falha && sorteio() < 0.5
      if (falha && !gravou) throw new FalhaCanal('transitoria', 'Erro 503 do canal')
      const { mudou } = db.run(
        'UPDATE remoto SET quantidade = ? WHERE canal_id = ? AND produto_id = (SELECT id FROM produto WHERE sku = ?)', quantidade, canal.id, sku)
      if (!mudou) throw new FalhaCanal('definitiva', 'Anúncio não existe no canal')
      if (gravou) throw new FalhaCanal('transitoria', 'Tempo esgotado')
    },
  }
}
