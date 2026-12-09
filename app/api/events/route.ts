import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readSession, SESSION_COOKIE } from "@/lib/auth/session";
import { database } from "@/lib/storage/database";
import { SavedEvent, eventId } from "@/lib/storage/events";

export const runtime = "nodejs";
const cookieName = "eventpilot_workspace";
const bodyLimit = 1_000_000;
const mutation = z.discriminatedUnion("action", [
  z.object({action: z.literal("save"), event: SavedEvent, revision: z.number().int().nonnegative()}),
  z.object({action: z.literal("import"), event: SavedEvent}),
  z.object({action: z.literal("delete"), id: eventId, revision: z.number().int().positive()}),
]);

function ownerFor(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {status, headers: {"Cache-Control": "no-store"}});
}

async function readBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing body");
  const decoder = new TextDecoder();
  let size = 0;
  let content = "";
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel();
        throw new RangeError("Event is too large to save.");
      }
      content += decoder.decode(value, {stream: true});
    }
    return JSON.parse(content + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}

function tokenFor(request: NextRequest) {
  const token = request.cookies.get(cookieName)?.value;
  return token && z.uuid().safeParse(token).success ? token : undefined;
}

export async function GET(request: NextRequest) {
  const session = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
  const previousToken = tokenFor(request);
  const token = previousToken ?? randomUUID();
  const owner = session ? `user:${session.userId}` : ownerFor(token);
  try {
    let rows;
    try {
      rows = await database().savedEvent.findMany({
        where: {owner}, orderBy: {updatedAt: "desc"},
        select: {revision: true, data: true},
      });
    } catch {
      await new Promise(resolve => setTimeout(resolve, 600));
      rows = await database().savedEvent.findMany({
        where: {owner}, orderBy: {updatedAt: "desc"},
        select: {revision: true, data: true},
      });
    }
    const response = json({
      events: rows.map(row => ({revision: row.revision, event: SavedEvent.parse(row.data)})),
      user: session ? {id: session.userId, username: session.username} : null,
    });
    if (!session && !previousToken) response.cookies.set(cookieName, token, {
      httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "strict", path: "/", maxAge: 31_536_000,
    });
    return response;
  } catch (error) {
    console.error("Unable to load workspace events", error instanceof Error ? error.name : "Unknown error");
    return json({message: "Could not open the events database. Check the connection and try again."}, 503);
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || URL.parse(origin)?.host !== request.headers.get("host")) return json({message: "Open EventPilot in this browser to save events."}, 403);
  const session = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
  const token = tokenFor(request);
  if (!session && !token) return json({message: "Your workspace session is missing. Reopen saved events and try again."}, 401);
  let body: unknown;
  try { body = await readBody(request); }
  catch (error) { return error instanceof RangeError ? json({message: error.message}, 413) : json({message: "Send a valid event."}, 400); }
  const result = mutation.safeParse(body);
  if (!result.success) return json({message: "This event contains unsupported data."}, 400);
  const change = result.data;
  const owner = session ? `user:${session.userId}` : ownerFor(token!);
  try {
    const table = database().savedEvent;
    if (change.action === "import") {
      const row = await table.upsert({
        where: {owner_id: {owner, id: change.event.id}},
        create: {owner, id: change.event.id, data: change.event},
        update: {}, select: {data: true, revision: true},
      });
      return json({event: SavedEvent.parse(row.data), revision: row.revision});
    }
    if (change.action === "delete") {
      const result = await table.deleteMany({where: {owner, id: change.id, revision: change.revision}});
      if (result.count) return json({ok: true});
    } else if (change.revision === 0) {
      await table.create({data: {owner, id: change.event.id, data: change.event}});
      return json({revision: 1});
    } else {
      const result = await table.updateMany({
        where: {owner, id: change.event.id, revision: change.revision},
        data: {data: change.event, revision: {increment: 1}},
      });
      if (result.count) return json({revision: change.revision + 1});
    }
    return json({message: "This event changed in another tab. Reload saved events before trying again."}, 409);
  } catch (error) {
    if ((error as {code?: string} | null)?.code === "P2002") return json({message: "This event already exists. Reload saved events."}, 409);
    console.error("Unable to save workspace event", error instanceof Error ? error.name : "Unknown error");
    return json({message: "The database could not save this change. Try again."}, 503);
  }
}

