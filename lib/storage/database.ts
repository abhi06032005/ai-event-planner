import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@/generated/prisma/client";

const shared = globalThis as typeof globalThis & {eventPilotPrisma?: PrismaClient};

export function database() {
  if (shared.eventPilotPrisma) return shared.eventPilotPrisma;
  const url = process.env.DATABASE_URL?.trim() || "file:./.eventpilot.db";
  if (process.env.VERCEL && url.startsWith("file:")) {
    throw new Error("Configure a durable libSQL database for Vercel.");
  }
  const adapter = new PrismaLibSql({url, authToken: process.env.DATABASE_AUTH_TOKEN});
  const client = new PrismaClient({adapter});
  shared.eventPilotPrisma = client;
  return client;
}

