import { PayloadTooLargeError, readBoundedJson } from "@/lib/validation/request";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  hashPassword,
  readSession,
  SESSION_COOKIE,
  signSession,
  verifyPassword,
} from "@/lib/auth/session";
import { database } from "@/lib/storage/database";

export const runtime = "nodejs";

const credentials = z.object({
  action: z.enum(["login", "register"]),
  username: z.string().trim().min(3, "Username must be at least 3 characters.").max(32, "Username is too long.")
    .regex(/^[a-zA-Z0-9_-]+$/, "Username can only use letters, numbers, - and _."),
  password: z.string().min(6, "Password must be at least 6 characters.").max(100),
});

const attempts = new Map<string, {count: number; until: number}>();
const logoutSchema = z.object({ action: z.literal("logout") });
const payloadSchema = z.union([credentials, logoutSchema]);

const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: NextRequest) {
  const session = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
  return respond({ user: session ? { id: session.userId, username: session.username } : null });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || URL.parse(origin)?.host !== request.headers.get("host")) {
    return respond({ message: "Open EventPilot in this browser to sign in." }, 403);
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, 4096);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return respond({message: "Request too large."}, 413);
    return respond({ message: "Send valid JSON." }, 400);
  }

  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) {
    return respond({ message: parsed.error.issues[0]?.message || "Invalid credentials format." }, 400);
  }

  if (parsed.data.action === "logout") {
    const res = respond({ user: null });
    res.cookies.set(SESSION_COOKIE, "", {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return res;
  }

  const now = Date.now();
  for (const [key, attempt] of attempts) if (attempt.until <= now) attempts.delete(key);
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "local";
  const attempt = attempts.get(ip) ?? {count: 0, until: now + 60_000};
  if (attempt.count >= 12 || (!attempts.has(ip) && attempts.size >= 1000)) return respond({message: "Too many sign-in attempts. Try again in a minute."}, 429);
  attempts.set(ip, {...attempt, count: attempt.count + 1});
  const username = parsed.data.username.toLowerCase();
  const password = parsed.data.password;

  try {
    const users = database().user;
    let user: { id: string; username: string };

    if (parsed.data.action === "register") {
      const existing = await users.findUnique({ where: { username } });
      if (existing) {
        return respond({ message: "Username already exists. Sign in instead." }, 409);
      }
      const passwordHash = await hashPassword(password);
      const created = await users.create({ data: { username, passwordHash } });
      user = { id: created.id, username: created.username };
    } else {
      const found = await users.findUnique({ where: { username } });
      if (!found || !(await verifyPassword(password, found.passwordHash))) {
        return respond({ message: "Invalid username or password." }, 401);
      }
      user = { id: found.id, username: found.username };
    }

    const token = await signSession({ userId: user.id, username: user.username });
    const res = respond({ user });
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2002") {
      return respond({ message: "Username already exists. Sign in instead." }, 409);
    }
    console.error("Auth error", err instanceof Error ? err.name : "Unknown");
    return respond({ message: "Authentication failed. Check database connection and try again." }, 503);
  }
}
