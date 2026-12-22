import { DatabaseSync } from 'node:sqlite'
import { comTransacao, type Db } from './db.ts'

export function abrirNode(caminho = ':memory:'): Db {
  const d = new DatabaseSync(caminho)
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  return comTransacao({
    all: <T>(sql: string, ...p: (string | number | null)[]) => d.prepare(sql).all(...p) as T[],
    get: <T>(sql: string, ...p: (string | number | null)[]) => d.prepare(sql).get(...p) as T | undefined,
    run: (sql, ...p) => {
      const r = d.prepare(sql).run(...p)
      return { id: Number(r.lastInsertRowid), mudou: Number(r.changes) }
    },
    exec: (sql) => d.exec(sql),
  })
}
