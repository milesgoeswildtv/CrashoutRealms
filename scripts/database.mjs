import { readFile } from "node:fs/promises";

export async function migrateDatabase(db) {
  const migrations = ["0001_platform.sql", "0002_formation_playtest.sql"];
  for (const file of migrations) {
    const sql = await readFile(new URL("../migrations/" + file, import.meta.url), "utf8");
    const statements = sql.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/g) ?? [];
    await db.batch(statements.map(statement => db.prepare(statement.trim())));
  }
}
