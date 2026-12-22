/**
 * A small in-memory D1 for tests: real SQLite with the project's real migrations,
 * and D1's limit of 100 bound parameters per query (plain SQLite allows far more, which would hide bugs).
 */
import { DatabaseSync } from "node:sqlite";

const migrations = import.meta.glob("../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
export const D1_MAX_PARAMS = 100;

export function createD1() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of Object.keys(migrations).sort()) sqlite.exec(migrations[file]!);

  const statement = (sql: string, params: unknown[] = []) => {
    const rows = () => {
      if (params.length > D1_MAX_PARAMS) throw new Error("D1_ERROR: too many SQL variables");
      return sqlite.prepare(sql).all(...params);
    };
    return {
      bind: (...p: unknown[]) => statement(sql, p),
      all: async () => ({ results: rows() }),
      first: async () => rows()[0] ?? null,
      run: async () => {
        if (params.length > D1_MAX_PARAMS) throw new Error("D1_ERROR: too many SQL variables");
        const r = sqlite.prepare(sql).run(...params);
        return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
    };
  };
  const db = {
    prepare: (sql: string) => statement(sql),
    batch: async (stmts: { run(): Promise<unknown> }[]) => {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  } as unknown as D1Database;
  return { db, sqlite };
}

/** Inserts one item; only the fields a test cares about need to be given. */
export function addItem(sqlite: DatabaseSync, item: { id: string } & Record<string, unknown>) {
  const now = new Date().toISOString();
  const row: Record<string, unknown> = {
    url: `https://example.com/${item.id}`, source_id: "s", source_name: "Source", title_raw: `Raw ${item.id}`,
    hint_area: "backend", published_at: now, fetched_at: now, ...item,
  };
  const cols = Object.keys(row);
  sqlite.prepare(`INSERT INTO items (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...Object.values(row));
}
