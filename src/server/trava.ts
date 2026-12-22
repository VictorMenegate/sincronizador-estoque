import type { Db } from './db.ts'
import { iso } from './repo.ts'

/** Tempo sem renovação depois do qual a trava é considerada abandonada. */
export const VALIDADE_MS = 60_000
export const tomar = (db: Db, nome: string, dono: string, agora: number) =>
  db.run(`INSERT INTO trava (nome, dono, expira_em) VALUES (?1, ?2, ?3)
    ON CONFLICT (nome) DO UPDATE SET dono = excluded.dono, expira_em = excluded.expira_em WHERE trava.expira_em <= ?4`,
  nome, dono, iso(agora + VALIDADE_MS), iso(agora)).mudou === 1
/** Falso quando outro processo já tomou o lugar: quem perdeu não pode mais escrever. */
export const renovar = (db: Db, nome: string, dono: string, agora: number) =>
  db.run('UPDATE trava SET expira_em = ? WHERE nome = ? AND dono = ?', iso(agora + VALIDADE_MS), nome, dono).mudou === 1
export const soltar = (db: Db, nome: string, dono: string) => { db.run('DELETE FROM trava WHERE nome = ? AND dono = ?', nome, dono) }
export const ocupada = (db: Db, nome: string, agora: number) =>
  db.get('SELECT 1 FROM trava WHERE nome = ? AND expira_em > ?', nome, iso(agora)) !== undefined
