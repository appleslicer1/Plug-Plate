import type { NextRequest } from "next/server";
import { ready } from "@/lib/db";

const DEVICE_RE = /^[a-zA-Z0-9-]{8,64}$/;
const MAX_FAVORITES = 200;

function device(request: NextRequest) {
  const id = request.headers.get("x-device-id") ?? "";
  return DEVICE_RE.test(id) ? id : undefined;
}

async function sqlOrNull() {
  try {
    return await ready();
  } catch (e) {
    console.error("db unavailable", e);
    return null;
  }
}

export async function GET(request: NextRequest) {
  const id = device(request);
  if (!id) return Response.json({ error: "Gerät unbekannt" }, { status: 400 });
  const sql = await sqlOrNull();
  if (!sql) return Response.json({ favorites: [], stored: false });
  const rows = await sql`SELECT data FROM favorites WHERE device_id = ${id} ORDER BY created_at DESC LIMIT ${MAX_FAVORITES}`;
  return Response.json({ favorites: rows.map((r) => r.data), stored: true });
}

export async function PUT(request: NextRequest) {
  const id = device(request);
  if (!id) return Response.json({ error: "Gerät unbekannt" }, { status: 400 });
  const body = await request.json().catch(() => null);
  const itemId = body?.id;
  if (typeof itemId !== "string" || itemId.length > 200) return Response.json({ error: "Ungültig" }, { status: 400 });
  const data = JSON.stringify(body);
  if (data.length > 20000) return Response.json({ error: "Zu groß" }, { status: 413 });
  const sql = await sqlOrNull();
  if (!sql) return Response.json({ stored: false });
  await sql`INSERT INTO favorites (device_id, item_id, data) VALUES (${id}, ${itemId}, ${data}::jsonb)
            ON CONFLICT (device_id, item_id) DO UPDATE SET data = EXCLUDED.data`;
  return Response.json({ stored: true });
}

export async function DELETE(request: NextRequest) {
  const id = device(request);
  const itemId = request.nextUrl.searchParams.get("id");
  if (!id || !itemId) return Response.json({ error: "Ungültig" }, { status: 400 });
  const sql = await sqlOrNull();
  if (!sql) return Response.json({ stored: false });
  await sql`DELETE FROM favorites WHERE device_id = ${id} AND item_id = ${itemId}`;
  return Response.json({ stored: true });
}
