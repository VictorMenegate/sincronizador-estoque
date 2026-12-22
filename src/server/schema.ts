import type { Db } from './db.ts'
export { semear } from './semente.ts'

export function criarTabelas(db: Db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS fonte (
    id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE,
    parada INTEGER NOT NULL DEFAULT 0 CHECK (parada IN (0, 1)), lida_em TEXT
  );
  CREATE TABLE IF NOT EXISTS produto (
    id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, nome TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('simples', 'kit')),
    fonte_id INTEGER REFERENCES fonte(id),
    fisico INTEGER NOT NULL DEFAULT 0 CHECK (fisico >= 0),
    seguranca INTEGER NOT NULL DEFAULT 0 CHECK (seguranca >= 0),
    lido_em TEXT,
    CHECK ((tipo = 'simples') = (fonte_id IS NOT NULL)), CHECK (tipo = 'simples' OR fisico = 0)
  );
  CREATE TABLE IF NOT EXISTS kit_item (
    kit_id INTEGER NOT NULL REFERENCES produto(id) ON DELETE CASCADE,
    componente_id INTEGER NOT NULL REFERENCES produto(id),
    quantidade INTEGER NOT NULL CHECK (quantidade > 0),
    PRIMARY KEY (kit_id, componente_id), CHECK (kit_id <> componente_id)
  );
  CREATE TABLE IF NOT EXISTS movimento (
    id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produto(id),
    delta INTEGER NOT NULL, saldo INTEGER NOT NULL, motivo TEXT NOT NULL, em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS movimento_produto ON movimento (produto_id, id);
  CREATE TABLE IF NOT EXISTS canal (
    id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE,
    modo TEXT NOT NULL CHECK (modo IN ('desligado', 'simulacao', 'ativo')),
    pausa_motivo TEXT, pausa_ate TEXT,
    seguranca INTEGER NOT NULL DEFAULT 0 CHECK (seguranca >= 0),
    fatia_pct INTEGER NOT NULL DEFAULT 100 CHECK (fatia_pct BETWEEN 0 AND 100),
    fonte_velha_min INTEGER NOT NULL DEFAULT 45 CHECK (fonte_velha_min > 0),
    queda_pct INTEGER NOT NULL DEFAULT 60 CHECK (queda_pct BETWEEN 1 AND 100),
    queda_minimo INTEGER NOT NULL DEFAULT 10 CHECK (queda_minimo > 0),
    zeros_pct INTEGER NOT NULL DEFAULT 20 CHECK (zeros_pct BETWEEN 0 AND 100),
    zeros_minimo INTEGER NOT NULL DEFAULT 3 CHECK (zeros_minimo >= 0),
    chamadas_max INTEGER NOT NULL DEFAULT 60 CHECK (chamadas_max > 0),
    sim_falha_pct INTEGER NOT NULL DEFAULT 0 CHECK (sim_falha_pct BETWEEN 0 AND 100),
    sim_rajada INTEGER NOT NULL DEFAULT 12 CHECK (sim_rajada > 0),
    sim_fora INTEGER NOT NULL DEFAULT 0 CHECK (sim_fora IN (0, 1)),
    CHECK (pausa_ate IS NULL OR pausa_motivo IS NOT NULL)
  );
  CREATE TABLE IF NOT EXISTS reserva (
    id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produto(id),
    quantidade INTEGER NOT NULL CHECK (quantidade > 0), pedido TEXT NOT NULL,
    canal_id INTEGER REFERENCES canal(id),
    estado TEXT NOT NULL DEFAULT 'aberta' CHECK (estado IN ('aberta', 'baixada', 'cancelada')),
    criada_em TEXT NOT NULL, encerrada_em TEXT
  );
  CREATE INDEX IF NOT EXISTS reserva_estado ON reserva (estado, produto_id);
  -- O que sabemos do anúncio. A verdade do canal fica em "remoto", que só o simulador toca.
  CREATE TABLE IF NOT EXISTS anuncio (
    canal_id INTEGER NOT NULL REFERENCES canal(id), produto_id INTEGER NOT NULL REFERENCES produto(id),
    lido INTEGER, lido_em TEXT, publicado INTEGER, publicado_em TEXT,
    fatia_pct INTEGER CHECK (fatia_pct BETWEEN 0 AND 100), teto INTEGER CHECK (teto >= 0),
    divergente_desde TEXT, PRIMARY KEY (canal_id, produto_id)
  );
  CREATE TABLE IF NOT EXISTS remoto (
    canal_id INTEGER NOT NULL REFERENCES canal(id), produto_id INTEGER NOT NULL REFERENCES produto(id),
    quantidade INTEGER NOT NULL CHECK (quantidade >= 0), PRIMARY KEY (canal_id, produto_id)
  );
  CREATE TABLE IF NOT EXISTS liberacao (
    canal_id INTEGER NOT NULL, produto_id INTEGER NOT NULL, piso INTEGER NOT NULL CHECK (piso >= 0),
    criada_em TEXT NOT NULL, expira_em TEXT NOT NULL,
    PRIMARY KEY (canal_id, produto_id),
    FOREIGN KEY (canal_id, produto_id) REFERENCES anuncio (canal_id, produto_id)
  );
  CREATE TABLE IF NOT EXISTS ciclo (
    id INTEGER PRIMARY KEY, tipo TEXT NOT NULL CHECK (tipo IN ('publicacao', 'conferencia')),
    origem TEXT NOT NULL CHECK (origem IN ('manual', 'automatico')),
    estado TEXT NOT NULL CHECK (estado IN ('rodando', 'concluido', 'falhou', 'interrompido')),
    inicio TEXT NOT NULL, fim TEXT, erro TEXT
  );
  CREATE TABLE IF NOT EXISTS ciclo_canal (
    ciclo_id INTEGER NOT NULL REFERENCES ciclo(id) ON DELETE CASCADE, canal_id INTEGER NOT NULL REFERENCES canal(id),
    modo TEXT NOT NULL, nota TEXT, chamadas INTEGER NOT NULL DEFAULT 0, espera_ms INTEGER NOT NULL DEFAULT 0,
    divergentes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ciclo_id, canal_id)
  );
  CREATE TABLE IF NOT EXISTS ciclo_item (
    ciclo_id INTEGER NOT NULL REFERENCES ciclo(id) ON DELETE CASCADE, canal_id INTEGER NOT NULL REFERENCES canal(id),
    produto_id INTEGER NOT NULL REFERENCES produto(id), antes INTEGER, esperado INTEGER NOT NULL,
    resultado TEXT NOT NULL CHECK (resultado IN ('publicado', 'simulado', 'igual', 'segurado', 'falhou', 'adiado')),
    motivo TEXT, tentativas INTEGER NOT NULL DEFAULT 0, erro TEXT,
    PRIMARY KEY (ciclo_id, canal_id, produto_id)
  );
  CREATE INDEX IF NOT EXISTS ciclo_item_celula ON ciclo_item (canal_id, produto_id, ciclo_id);
  CREATE TABLE IF NOT EXISTS trava (nome TEXT PRIMARY KEY, dono TEXT NOT NULL, expira_em TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS config (
    id INTEGER PRIMARY KEY CHECK (id = 1), automatico INTEGER NOT NULL DEFAULT 0 CHECK (automatico IN (0, 1)),
    intervalo_min INTEGER NOT NULL DEFAULT 15 CHECK (intervalo_min BETWEEN 1 AND 1440)
  );`)
}
