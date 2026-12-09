import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";
import { PrismaClient } from "@/generated/prisma/client";

type StoredRow = {
  owner: string;
  id: string;
  revision: number;
  data: unknown;
  updatedAt: string;
};

type StoredUser = {
  id: string;
  username: string;
  passwordHash: string;
  createdAt: string;
};

type UserDelegate = {
  findUnique: (args: { where: { username: string } }) => Promise<StoredUser | null>;
  create: (args: { data: { username: string; passwordHash: string } }) => Promise<StoredUser>;
};

type SavedEventDelegate = {
  findMany: (args: {
    where: {owner: string};
    orderBy?: {updatedAt: "asc" | "desc"};
    select: {revision: true; data: true};
  }) => Promise<Array<{revision: number; data: unknown}>>;
  upsert: (args: {
    where: {owner_id: {owner: string; id: string}};
    create: {owner: string; id: string; data: unknown};
    update: Record<string, never>;
    select: {data: true; revision: true};
  }) => Promise<{data: unknown; revision: number}>;
  deleteMany: (args: {where: {owner: string; id: string; revision: number}}) => Promise<{count: number}>;
  create: (args: {data: {owner: string; id: string; data: unknown}}) => Promise<unknown>;
  updateMany: (args: {
    where: {owner: string; id: string; revision: number};
    data: {data: unknown; revision: {increment: number}};
  }) => Promise<{count: number}>;
};

export type DatabaseClient = {
  user: UserDelegate;
  savedEvent: SavedEventDelegate;
};

const shared = globalThis as typeof globalThis & {
  eventPilotPrisma?: DatabaseClient;
  eventPilotPgPool?: Pool;
};

function createLocalFileStore(filePath: string): DatabaseClient {
  const usersFile = filePath.replace(/(\.json)?$/, ".users.json");
  const readUsers = (): StoredUser[] => {
    try {
      if (!existsSync(usersFile)) return [];
      const parsed = JSON.parse(readFileSync(usersFile, "utf8"));
      return Array.isArray(parsed) ? (parsed as StoredUser[]) : [];
    } catch {
      return [];
    }
  };
  const writeUsers = (users: StoredUser[]) => {
    writeFileSync(usersFile, JSON.stringify(users), "utf8");
  };
  const readRows = (): StoredRow[] => {
    try {
      if (!existsSync(filePath)) return [];
      const raw = readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as StoredRow[]) : [];
    } catch {
      return [];
    }
  };
  const writeRows = (rows: StoredRow[]) => {
    writeFileSync(filePath, JSON.stringify(rows), "utf8");
  };

  return {
    user: {
      async findUnique(args) {
        return readUsers().find(u => u.username === args.where.username) ?? null;
      },
      async create(args) {
        const users = readUsers();
        if (users.some(u => u.username === args.data.username)) {
          throw Object.assign(new Error("Unique constraint failed"), {code: "P2002"});
        }
        const created: StoredUser = {
          id: crypto.randomUUID(),
          username: args.data.username,
          passwordHash: args.data.passwordHash,
          createdAt: new Date().toISOString(),
        };
        users.push(created);
        writeUsers(users);
        return created;
      },
    },
    savedEvent: {
      async findMany(args) {
        const rows = readRows()
          .filter(r => r.owner === args.where.owner)
          .sort((a, b) =>
            args.orderBy?.updatedAt === "asc"
              ? a.updatedAt.localeCompare(b.updatedAt)
              : b.updatedAt.localeCompare(a.updatedAt),
          );
        return rows.map(r => ({revision: r.revision, data: r.data}));
      },
      async upsert(args) {
        const rows = readRows();
        const {owner, id} = args.where.owner_id;
        const existing = rows.find(r => r.owner === owner && r.id === id);
        if (existing) return {data: existing.data, revision: existing.revision};
        const created: StoredRow = {
          owner,
          id,
          revision: 1,
          data: args.create.data,
          updatedAt: new Date().toISOString(),
        };
        rows.push(created);
        writeRows(rows);
        return {data: created.data, revision: created.revision};
      },
      async deleteMany(args) {
        const rows = readRows();
        const next = rows.filter(
          r => !(r.owner === args.where.owner && r.id === args.where.id && r.revision === args.where.revision),
        );
        const count = rows.length - next.length;
        if (count) writeRows(next);
        return {count};
      },
      async create(args) {
        const rows = readRows();
        const dup = rows.some(r => r.owner === args.data.owner && r.id === args.data.id);
        if (dup) throw Object.assign(new Error("Unique constraint failed"), {code: "P2002"});
        const created: StoredRow = {
          owner: args.data.owner,
          id: args.data.id,
          revision: 1,
          data: args.data.data,
          updatedAt: new Date().toISOString(),
        };
        rows.push(created);
        writeRows(rows);
        return created;
      },
      async updateMany(args) {
        const rows = readRows();
        let count = 0;
        const next = rows.map(r => {
          if (r.owner === args.where.owner && r.id === args.where.id && r.revision === args.where.revision) {
            count++;
            return {
              ...r,
              data: args.data.data,
              revision: r.revision + args.data.revision.increment,
              updatedAt: new Date().toISOString(),
            };
          }
          return r;
        });
        if (count) writeRows(next);
        return {count};
      },
    },
  };
}

export function database(): DatabaseClient {
  if (shared.eventPilotPrisma) return shared.eventPilotPrisma;

  const url = (
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_PRISMA_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    ""
  );

  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const pool = shared.eventPilotPgPool ??= new Pool({
      connectionString: url,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
    });
    attachDatabasePool(pool);
    const adapter = new PrismaPg(pool);
    const client = new PrismaClient({adapter}) as unknown as DatabaseClient;
    shared.eventPilotPrisma = client;
    return client;
  }

  if (process.env.VERCEL) {
    throw new Error("Configure PostgreSQL DATABASE_URL (or POSTGRES_PRISMA_URL) on Vercel.");
  }

  const localStore = createLocalFileStore(process.env.LOCAL_STORE_FILE?.trim() || ".eventpilot-local.json");
  shared.eventPilotPrisma = localStore;
  return localStore;
}
