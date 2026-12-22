import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { acharProduto, carregarEstoque, iso } from './repo.ts'

/** Muda o físico e guarda o movimento. Contagem manual vale como leitura fresca. */
export function mover(db: Db, produtoId: number, delta: number, motivo: string, agora: number, contagem = false) {
  db.tx(() => {
    if (!db.run("UPDATE produto SET fisico = fisico + ?1 WHERE id = ?2 AND tipo = 'simples' AND fisico + ?1 >= 0", delta, produtoId).mudou) {
      throw new ErroDeRegra(`Falta estoque de ${acharProduto(db, produtoId).nome}`, 409)
    }
    const saldo = db.get<{ fisico: number }>('SELECT fisico FROM produto WHERE id = ?', produtoId)!.fisico
    db.run('INSERT INTO movimento (produto_id, delta, saldo, motivo, em) VALUES (?, ?, ?, ?, ?)', produtoId, delta, saldo, motivo, iso(agora))
    if (contagem) db.run('UPDATE produto SET lido_em = ? WHERE id = ?', iso(agora), produtoId)
  })
}

export interface NovaReserva { produtoId: number; quantidade: number; pedido: string; canalId: number | null }

/** Pedido manual respeita o saldo. Venda vinda de canal já aconteceu: entra mesmo sem saldo e aparece como falta. */
export function reservar(db: Db, r: NovaReserva, agora: number): number {
  return db.tx(() => {
    const p = acharProduto(db, r.produtoId)
    const livre = carregarEstoque(db, agora).saldos.get(p.id)!.livre
    if (p.tipo === 'kit' && !p.componentes.length) throw new ErroDeRegra('Kit sem componentes', 409)
    if (r.canalId === null && livre < r.quantidade) throw new ErroDeRegra(`Só ${livre} livres de ${p.nome}`, 409)
    if (r.canalId !== null) {
      const { mudou } = db.run('UPDATE remoto SET quantidade = MAX(0, quantidade - ?) WHERE canal_id = ? AND produto_id = ?', r.quantidade, r.canalId, r.produtoId)
      if (!mudou) throw new ErroDeRegra('Produto sem anúncio neste canal', 409)
      // O canal já descontou esta venda: sem ajustar o espelho, ela pareceria uma edição feita por fora.
      db.run('UPDATE anuncio SET lido = MAX(0, lido - ?1), publicado = MAX(0, publicado - ?1) WHERE canal_id = ?2 AND produto_id = ?3', r.quantidade, r.canalId, r.produtoId)
    }
    return db.run('INSERT INTO reserva (produto_id, quantidade, pedido, canal_id, criada_em) VALUES (?, ?, ?, ?, ?)',
      r.produtoId, r.quantidade, r.pedido, r.canalId, iso(agora)).id
  })
}

export function encerrarReserva(db: Db, id: number, como: 'baixada' | 'cancelada', agora: number) {
  db.tx(() => {
    const r = db.get<{ produto: number; quantidade: number; pedido: string; estado: string }>(
      'SELECT produto_id AS produto, quantidade, pedido, estado FROM reserva WHERE id = ?', id)
    if (!r) throw new ErroDeRegra('Reserva não encontrada', 404)
    if (r.estado !== 'aberta') throw new ErroDeRegra(`Reserva já ${r.estado}`, 409)
    if (como === 'baixada') {
      const p = acharProduto(db, r.produto)
      const saidas = p.tipo === 'simples' ? [{ id: p.id, quantidade: 1 }] : p.componentes
      for (const s of saidas) mover(db, s.id, -s.quantidade * r.quantidade, `Pedido ${r.pedido}`, agora)
    }
    db.run('UPDATE reserva SET estado = ?, encerrada_em = ? WHERE id = ?', como, iso(agora), id)
  })
}
