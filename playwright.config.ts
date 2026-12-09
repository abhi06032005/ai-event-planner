import { defineConfig } from "@playwright/test";
const port = Number(process.env.E2E_PORT || 3210);
export default defineConfig({
  testDir: "./tests/browser",
  expect: {timeout: 12_000},
  use: {baseURL: `http://127.0.0.1:${port}`, channel: process.env.PLAYWRIGHT_CHANNEL || undefined},
  webServer: {command: `npm run db:generate && npm run db:setup && npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/api/events`, timeout: 90_000,
    env: {GEMINI_API_KEY: "", GROQ_API_KEY: "", DATABASE_URL: "file:./.eventpilot-test.db", DATABASE_AUTH_TOKEN: ""}},
  workers: 1,
});
