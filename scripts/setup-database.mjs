import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { createClient } from "@libsql/client";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}
const url = process.env.DATABASE_URL?.trim() || "file:./.eventpilot.db";
const db = createClient({url, authToken: process.env.DATABASE_AUTH_TOKEN});
const migrations = new URL("../prisma/migrations/", import.meta.url);
try {
  await db.execute("CREATE TABLE IF NOT EXISTS _eventpilot_migrations (name TEXT PRIMARY KEY NOT NULL)");
  const applied = new Set((await db.execute("SELECT name FROM _eventpilot_migrations")).rows.map(row => row.name));
  const directories = (await readdir(migrations, {withFileTypes: true})).filter(item => item.isDirectory()).map(item => item.name).sort();
  for (const name of directories) {
    if (applied.has(name)) continue;
    const sql = await readFile(new URL(name + "/migration.sql", migrations), "utf8");
    const statements = sql.split(";").map(statement => statement.trim()).filter(Boolean);
    await db.migrate([...statements, {sql: "INSERT INTO _eventpilot_migrations (name) VALUES (?)", args: [name]}]);
    console.log("Applied", name);
  }
  console.log("EventPilot database is ready.");
} finally {
  db.close();
}

