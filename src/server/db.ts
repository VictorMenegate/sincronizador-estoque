/** Contrato mínimo de banco: o servidor usa node:sqlite e a demo usa sql.js, com o mesmo SQL. */
export type Valor = string | number | null
export interface Db {
  all<T>(sql: string, ...p: Valor[]): T[]
  get<T>(sql: string, ...p: Valor[]): T | undefined
  run(sql: string, ...p: Valor[]): { id: number; mudou: number }
  exec(sql: string): void
  /** Tudo ou nada. Aninhada, participa da transação de fora. */
  tx<T>(fn: () => T): T
}

export function comTransacao(base: Omit<Db, 'tx'>): Db {
  let dentro = false
  return {
    ...base,
    tx(fn) {
      if (dentro) return fn()
      base.exec('BEGIN')
      dentro = true
      try {
        const r = fn()
        base.exec('COMMIT')
        return r
      } catch (e) {
        base.exec('ROLLBACK')
        throw e
      } finally {
        dentro = false
      }
    },
  }
}
