import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDbPath = path.resolve(__dirname, "..", "twiggy.db");
const schemaCandidates = [
  path.resolve(__dirname, "schema.sql"),
  path.resolve(__dirname, "..", "src", "schema.sql"),
];
const schemaPath = schemaCandidates.find((p) => fs.existsSync(p)) ?? schemaCandidates[0];

let dbInstance: DatabaseSync | null = null;

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) return dbInstance;
  const dbPath = customPath ?? process.env.DB_PATH ?? defaultDbPath;
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  const schema = fs.readFileSync(schemaPath, "utf-8");
  db.exec(schema);
  if (!customPath) dbInstance = db;
  return db;
}

export function resetDbForTests(): DatabaseSync {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
  }
  const db = new DatabaseSync(":memory:");
  const schema = fs.readFileSync(schemaPath, "utf-8");
  db.exec(schema);
  dbInstance = db;
  return db;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
