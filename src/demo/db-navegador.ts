import initSqlJs from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm.wasm?url'
import { comTransacao, type Db, type Valor } from '../server/db.ts'

/** SQLite em memória no navegador: recarregar a página volta aos dados de exemplo. */
export async function abrirNavegador(): Promise<Db> {
  const SQL = await initSqlJs({ locateFile: () => wasm })
  const d = new SQL.Database()
  d.run('PRAGMA foreign_keys = ON')
  const all = <T>(sql: string, ...p: Valor[]): T[] => {
    const s = d.prepare(sql)
    try {
      s.bind(p)
      const linhas: T[] = []
      while (s.step()) linhas.push(s.getAsObject() as T)
      return linhas
    } finally {
      s.free()
    }
  }
  return comTransacao({
    all,
    get: <T>(sql: string, ...p: Valor[]) => all<T>(sql, ...p)[0],
    run: (sql, ...p) => {
      d.run(sql, p)
      const mudou = d.getRowsModified()
      return { id: all<{ id: number }>('SELECT last_insert_rowid() AS id')[0]!.id, mudou }
    },
    exec: (sql) => { d.exec(sql) },
  })
}
