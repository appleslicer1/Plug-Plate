import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

let client: NeonQueryFunction<false, false> | null | undefined;
let schema: Promise<void> | undefined;

/** Returns a Neon SQL client, or null when DATABASE_URL is not configured (app still works). */
export function db() {
  if (client === undefined) {
    const url = process.env.DATABASE_URL;
    client = url ? neon(url) : null;
  }
  return client;
}

export async function ready() {
  const sql = db();
  if (!sql) return null;
  schema ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS api_cache (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      expires_at timestamptz NOT NULL
    )`;
    await sql`CREATE TABLE IF NOT EXISTS favorites (
      device_id text NOT NULL,
      item_id text NOT NULL,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (device_id, item_id)
    )`;
  })().catch((e) => {
    schema = undefined;
    throw e;
  });
  await schema;
  return sql;
}

const memory = new Map<string, { value: unknown; expires: number }>();

/** Two-level cache: in-memory per instance, then Neon. Failures in the cache never break requests. */
export async function cached<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
  const hit = memory.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  let sql: Awaited<ReturnType<typeof ready>> = null;
  try {
    sql = await ready();
    if (sql) {
      const rows = await sql`SELECT value FROM api_cache WHERE key = ${key} AND expires_at > now()`;
      if (rows.length) {
        memory.set(key, { value: rows[0].value, expires: Date.now() + ttlSec * 1000 });
        return rows[0].value as T;
      }
    }
  } catch (e) {
    console.warn("cache read failed", e);
  }
  const value = await fn();
  if (memory.size > 500) memory.delete(memory.keys().next().value!);
  memory.set(key, { value, expires: Date.now() + ttlSec * 1000 });
  if (sql) {
    const expires = new Date(Date.now() + ttlSec * 1000).toISOString();
    sql`INSERT INTO api_cache (key, value, expires_at) VALUES (${key}, ${JSON.stringify(value)}::jsonb, ${expires})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`.catch((e) =>
      console.warn("cache write failed", e),
    );
  }
  return value;
}
