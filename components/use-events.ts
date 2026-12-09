"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { legacyEventsKey, SavedEvent, type LocalEvent } from "@/lib/storage/events";

export type AuthUser = {id: string; username: string};
const userSchema = z.object({id: z.string(), username: z.string()});
const row = z.object({event: SavedEvent, revision: z.number().int().positive()});
type Change = {event: LocalEvent} | {id: string};
class WorkspaceError extends Error {
  constructor(message: string, readonly status: number) {super(message);}
}

async function api(payload?: unknown) {
  const response = await fetch("/api/events", payload ? {
    method: "POST", body: JSON.stringify(payload), headers: {"Content-Type": "application/json"},
  } : {cache: "no-store"});
  const data: unknown = await response.json();
  if (!response.ok) throw new WorkspaceError(z.object({message: z.string()}).parse(data).message, response.status);
  return data;
}
function format(error: unknown) {
  return error instanceof WorkspaceError ? error.message : "The events database could not be reached.";
}

export function useEvents() {
  const [events, setEvents] = useState<LocalEvent[]>([]);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(0);
  const [active, setActive] = useState<string>();
  const [ready, setReady] = useState(false);
  const versions = useRef(new Map<string, number>());
  const queue = useRef(Promise.resolve());
  const pending = useRef(new Map<string, Change>());
  const initial = useRef<Promise<void> | null>(null);

  const load = useCallback(async () => {
    try {
      const result = z.object({events: z.array(row), user: userSchema.nullable().optional()}).parse(await api());
      const activeUser = result.user ?? null;
      setUser(activeUser);
      const saved = new Map(result.events.map(record => [record.event.id, record]));
      let legacyWarning = "";
      try {
        const raw = !activeUser ? localStorage.getItem(legacyEventsKey) : null;
        if (raw) {
          const legacy = z.array(SavedEvent).parse(JSON.parse(raw));
          for (const event of legacy) {
            if (saved.has(event.id)) continue;
            const record = row.parse(await api({action: "import", event}));
            saved.set(record.event.id, record);
          }
          localStorage.removeItem(legacyEventsKey);
        }
        const selected = localStorage.getItem("eventpilot.active");
        if (selected && saved.has(selected)) setActive(selected);
        else setActive(undefined);
      } catch {
        legacyWarning = "Some plans in this browser could not be imported. The original browser data is still available.";
      }
      versions.current = new Map([...saved].map(([id, record]) => [id, record.revision]));
      setEvents([...saved.values()].map(record => record.event));
      setError(legacyWarning);
      setReady(true);
    } catch (error) {setError(format(error));}
  }, []);

  useEffect(() => {
    initial.current ??= load();
  }, [load]);

  function select(id?: string) {
    setActive(id);
    try {
      if (id) localStorage.setItem("eventpilot.active", id);
      else localStorage.removeItem("eventpilot.active");
    } catch {
      // The chosen view is optional. Event data is written to the database.
    }
  }

  function persist(change: Change) {
    const id = "event" in change ? change.event.id : change.id;
    pending.current.set(id, change);
    setSaving(value => value + 1);
    const operation = queue.current.then(async () => {
      if (pending.current.get(id) !== change) return;
      const revision = versions.current.get(id) ?? 0;
      try {
        if ("event" in change) {
          const result = z.object({revision: z.number().int().positive()}).parse(await api({action: "save", event: change.event, revision}));
          versions.current.set(id, result.revision);
        } else if (revision) {
          await api({action: "delete", id, revision});
          versions.current.delete(id);
        }
        if (pending.current.get(id) === change) pending.current.delete(id);
        if (!pending.current.size) setError("");
      } catch (error) {
        setError(format(error) + ' Changes shown here are still in this tab.');
      }
    }).finally(() => setSaving(value => value - 1));
    queue.current = operation;
  }

  function save(event: LocalEvent) {
    setEvents(previous => previous.some(item => item.id === event.id)
      ? previous.map(item => item.id === event.id ? event : item) : [event, ...previous]);
    persist({event});
  }
  function remove(id: string) {
    setEvents(previous => previous.filter(item => item.id !== id));
    persist({id});
  }
  async function authenticate(action: "login" | "register", username: string, password: string): Promise<string | undefined> {
    setAuthBusy(true);
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({action, username, password}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return typeof data.message === "string" ? data.message : "Authentication failed.";
      versions.current = new Map();
      pending.current.clear();
      setActive(undefined);
      setReady(false);
      await load();
      return undefined;
    } catch {
      return "Could not reach the authentication server.";
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    setAuthBusy(true);
    try {
      await fetch("/api/auth", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({action: "logout"}),
      });
      versions.current = new Map();
      pending.current.clear();
      setActive(undefined);
      setReady(false);
      await load();
    } finally {
      setAuthBusy(false);
    }
  }

  return {events, active, select, save, remove, error, saving, ready, user, authBusy, authenticate, logout,
    retry: () => {if (!ready || !pending.current.size) void load(); else [...pending.current.values()].forEach(persist);}};
}

