/** Vite/Vitest "?raw" imports: the file content as a string. */
declare module "*?raw" {
  const content: string;
  export default content;
}

// Only the part of node:sqlite used by test/d1.ts (the project's test types are the Workers ones).
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[];
      run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    };
  }
}

interface ImportMeta {
  glob(pattern: string, options: { query: string; import: string; eager: true }): Record<string, unknown>;
}
