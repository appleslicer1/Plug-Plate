import { connection } from "next/server";
import { ready } from "@/lib/db";

export async function GET() {
  await connection();
  let database = "not configured";
  try {
    const sql = await ready();
    if (sql) {
      await sql`SELECT 1`;
      database = "ok";
    }
  } catch {
    database = "error";
  }
  return Response.json({ ok: true, database }, { headers: { "Cache-Control": "no-store" } });
}
