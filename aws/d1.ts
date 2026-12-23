import { DatabaseSync, type SQLInputValue } from "node:sqlite";

// The part of Cloudflare's D1 interface that src/ uses, over a SQLite file.
class Statement {
  db: DatabaseSync;
  sql: string;
  params: SQLInputValue[];
  constructor(db: DatabaseSync, sql: string, params: SQLInputValue[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params: SQLInputValue[]) { return new Statement(this.db, this.sql, params); }
  rows() { return this.db.prepare(this.sql).all(...this.params) as Record<string, unknown>[]; }
  async all() { return { success: true, results: this.rows(), meta: {} }; }
  async run() { return this.all(); }
  async first(column?: string) {
    const row = this.rows()[0];
    return row ? (column ? row[column] : row) : null;
  }
}

export function openD1(file: string) {
  const db = new DatabaseSync(file);
  const d1 = {
    prepare: (sql: string) => new Statement(db, sql),
    async batch(statements: Statement[]) {
      db.exec("BEGIN");
      try {
        const out = statements.map((s) => ({ success: true, results: s.rows(), meta: {} }));
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return {
    d1: d1 as unknown as D1Database,
    changes: () => Number(db.prepare("SELECT total_changes() AS n").get()!.n),
    check: () => String(db.prepare("PRAGMA quick_check").get()!.quick_check),
    close: () => db.close(),
  };
}
