import { expect, test, type Page } from "@playwright/test";
import { birthday, fixture } from "../fixtures";

async function register(page: Page, username = `test_${crypto.randomUUID().slice(0, 12)}`) {
  await page.goto("/");
  await page.getByRole("button", {name: "New here? Create account"}).click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", {name: "Create account", exact: true}).click();
  await expect(page.getByRole("button", {name: `Sign out (${username})`})).toBeVisible();
}
async function seed(page: Page, events: unknown[]) {
  for (const event of events) {
    const response = await page.request.post("/api/events", {headers: {origin: new URL(page.url()).origin}, data: {action: "import", event}});
    expect(response.ok()).toBeTruthy();
  }
}
test.beforeEach(async ({page}, info) => {
  if (!info.title.startsWith("username and password") && !info.title.startsWith("anonymous access")) await register(page);
});

test("desktop planning, event edits, replan, export and local persistence", async ({page}) => {
  let generations = 0;
  await page.route("**/api/plan", async route => {
    const input = route.request().postDataJSON();
    generations++;
    const plan = fixture(input.requirements ?? {...birthday, guests: input.changes.guests});
    if (input.previous) {
      plan.version = input.previous.version + 1;
      plan.checklist = input.previous.checklist;
    }
    const activity = {agent: "auditor", status: "completed", kind: "finalized", at: new Date().toISOString(), message: "The audit and deterministic checks passed."};
    await route.fulfill({contentType: "application/x-ndjson", body: JSON.stringify({type: "activity", activity}) + "\n" + JSON.stringify({type: "result", plan}) + "\n"});
  });
  await page.goto("/");
  await expect(page.getByText("Database connected")).toHaveCount(0);
  const crewImages = page.locator(".crew-member img");
  await expect(crewImages).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await expect(crewImages.nth(i)).toHaveJSProperty("complete", true);
    expect(await crewImages.nth(i).evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await page.screenshot({path: "test-results/desktop.png", fullPage: true, caret: "initial"});
  await page.getByText("Use the event form").click();
  await page.getByRole("button", {name: "Sample: Hackathon"}).click();
  await expect(page.getByLabel("Event type")).toHaveValue("Hackathon");
  await expect(page.getByLabel("Budget amount")).toHaveValue("65000");
  await page.getByRole("button", {name: "Sample: Birthday"}).click();
  await expect(page.getByLabel("Event type")).toHaveValue("Birthday");
  await expect(page.getByLabel("Hackathon details")).toHaveCount(0);
  await page.getByLabel("Event type").selectOption("");
  await page.getByRole("button", {name: "Generate Event Plan"}).click();
  await expect(page.getByRole("alert").filter({hasText: "Choose an event type"})).toBeVisible();
  await page.getByLabel("Event type").selectOption("Birthday");
  await expect(page.getByLabel("Birthday details")).toBeVisible();
  await page.getByLabel("Event date").fill(birthday.date);
  await page.getByLabel("Budget amount").fill("50000");
  await page.getByLabel("Guest count").fill("100");
  await page.getByLabel("Event name").fill(birthday.name);
  await page.getByRole("button", {name: "Generate Event Plan"}).click();
  await expect(page.getByRole("heading", {name: birthday.name})).toBeVisible();
  await page.getByRole("button", {name: "Risks & audit"}).click();
  await page.getByText(/Agent execution details/).click();
  await expect(page.getByRole("log")).toContainText("deterministic checks passed");
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await page.getByRole("button", {name: "Add expense"}).click();
  await page.getByLabel("Expense name").fill("Deposit");
  await page.getByLabel("Amount", {exact: true}).fill("500");
  await page.getByRole("button", {name: "Save expense"}).click();
  await expect(page.getByText("₹49,500", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Edit Deposit"}).click();
  await page.getByLabel("Amount", {exact: true}).fill("750");
  await page.getByRole("button", {name: "Save expense"}).click();
  await expect(page.getByText("₹49,250", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Checklist", exact: true}).click();
  await page.getByRole("checkbox", {name: "Complete Confirm menu"}).check();
  await page.getByRole("button", {name: "Schedule", exact: true}).click();
  await page.getByRole("button", {name: "Edit Dinner"}).click();
  await page.getByLabel("Starts").fill(birthday.date + "T10:30");
  await page.getByRole("button", {name: "Save activity"}).click();
  await expect(page.locator(".dashboard").getByText(/overlaps with Dinner/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", {name: birthday.name})).toBeVisible();
  await expect(page.getByText("1/1", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.getByText("Deposit", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "What If?"}).click();
  await page.getByLabel("Guest count").fill("150");
  await page.getByRole("button", {name: "Generate proposal"}).click();
  await expect(page.getByText("100 → 150")).toBeVisible();
  await page.getByRole("button", {name: "Cancel", exact: true}).click();
  await page.getByLabel("Guest count").fill("150");
  await page.getByRole("button", {name: "Generate proposal"}).click();
  await page.getByRole("button", {name: "Accept Changes"}).click();
  await expect(page.locator(".stat").getByText("150", {exact: true})).toBeVisible();
  await expect(page.getByText("1/1", {exact: true})).toBeVisible();
  await expect(page.locator(".voice-reply")).toContainText("Your updated plan is saved.");
  await page.screenshot({path: "test-results/dashboard.png", fullPage: true});
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", {name: "JSON", exact: true}).click()]);
  expect(download.suggestedFilename()).toMatch(/Garden-Birthday.*json/);
  expect(generations).toBe(3);
  await page.emulateMedia({media: "print"});
  await expect(page.locator(".print-report")).toBeVisible();
  await page.emulateMedia({media: "screen"});
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", {name: "Delete event"}).click();
  await expect(page.getByText("No saved plans yet.")).toBeVisible();
});

test("saved events remain independent and restoring a version preserves expenses", async ({page}) => {
  const prior = fixture();
  const newer = fixture({...birthday, guests: 150});
  newer.version = 2;
  const wedding = fixture({...birthday, type: "Wedding", name: "Park Wedding", guests: 300, budget: 80_000_000});
  await seed(page, [
    {id: "first", name: birthday.name, plan: newer, versions: [prior], expenses: [{id: "deposit", name: "Deposit", categoryId: "food", date: birthday.date, amount: 50000}]},
    {id: "second", name: "Park Wedding", plan: wedding, versions: [], expenses: []},
  ]);
  await page.goto("/");
  await expect(page.getByText("Database connected")).toHaveCount(0);
  const navigation = page.getByRole("navigation", {name: "Workspace"});
  await navigation.getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Garden Birthday/}).click();
  await page.getByRole("button", {name: "Rename event"}).click();
  await page.getByLabel("Event name").fill("Garden Celebration");
  await page.getByRole("button", {name: "Save name"}).click();
  await page.getByRole("button", {name: "Risks & audit"}).click();
  await page.getByRole("button", {name: "Restore"}).click();
  await expect(page.getByRole("status")).toContainText("Restored version 1");
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.getByText("Deposit", {exact: true})).toBeVisible();
  await navigation.getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Park Wedding/}).click();
  await expect(page.locator(".stat").getByText("300", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.getByText("No expenses recorded.")).toBeVisible();
});

test("mobile form, conditional details, and missing-key handling", async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto("/");
  await expect(page.getByText("Database connected")).toHaveCount(0);
  await page.screenshot({path: "test-results/mobile.png", fullPage: true, caret: "initial"});
  await page.getByText("Use the event form").click();
  await page.getByLabel("Event type").selectOption("Hackathon");
  await expect(page.getByPlaceholder(/internet, mentor, judging/)).toBeVisible();
  await page.getByText("Additional preferences").click();
  await expect(page.getByLabel("Accessibility requirements")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByLabel("Event date").fill(birthday.date);
  await page.getByLabel("Budget amount").fill("150000");
  await page.getByLabel("Guest count").fill("200");
  await page.getByRole("button", {name: "Generate Event Plan"}).click();
  await expect(page.getByRole("alert").filter({hasText: "Gemini isn’t configured"})).toBeVisible();
  await expect(page.getByRole("button", {name: "Generate Event Plan"})).toBeEnabled();
});

test("interactive draft, voice plan generation, reload and session isolation", async ({page, browser}) => {
  await page.route("**/api/assistant", async route => {
    const body = route.request().postDataJSON();
    const msg = String(body.message).toLowerCase();
    if (msg.includes("birthday")) {
      await route.fulfill({json: {
        mode: "tools",
        language: "en",
        provider: "groq",
        toolCalls: [{name: "create_event", args: {type: "Birthday", guests: 100}}],
      }});
      return;
    }
    await route.fulfill({json: {
      mode: "tools",
      language: "en",
      provider: "groq",
      toolCalls: [{name: "complete_task", args: {taskTitle: "Confirm menu", completed: true}}],
    }});
  });
  await page.route("**/api/plan", route => {
    const {requirements} = route.request().postDataJSON();
    const at = new Date().toISOString();
    const activity = [
      {agent: "mastermind", kind: "started", status: "working", message: "Preparing the brief.", at},
      {agent: "workhorse", kind: "started", status: "working", message: "Building the schedule.", at, section: "schedule"},
      {agent: "auditor", kind: "audit", status: "reviewing", message: "Checking the draft.", at},
    ];
    const stream = [...activity.map(activity => ({type: "activity", activity})), {type: "result", plan: fixture(requirements)}];
    return route.fulfill({contentType: "application/x-ndjson", body: stream.map(event => JSON.stringify(event)).join("\n") + "\n"});
  });
  await page.goto("/");
  const crew = page.getByRole("region", {name: "Meet the crew"});
  await expect(crew.getByRole("button")).toHaveCount(3);
  await crew.getByRole("button", {name: /Workhorse/}).click();
  await expect(page.locator(".voice-reply")).toContainText("Workhorse here!");
  await expect(page.getByRole("region", {name: "Voice assistant"})).toHaveAttribute("data-agent", "workhorse");

  await page.getByRole("textbox", {name: "Voice command"}).fill("Plan a birthday for 100 guests");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(page.getByRole("region", {name: "Interactive plan details"})).toBeVisible();
  await page.getByRole("button", {name: "Tomorrow"}).click();
  await page.getByRole("button", {name: "₹50,000"}).click();
  await page.getByRole("button", {name: "Generate plan"}).click();
  await expect(page.getByRole("heading", {name: "Birthday"})).toBeVisible();

  await page.getByRole("textbox", {name: "Voice command"}).fill("complete task confirm menu");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(page.getByRole("checkbox", {name: "Complete Confirm menu"})).toBeChecked();
  await page.reload();
  await expect(page.getByRole("heading", {name: "Birthday"})).toBeVisible();
  await expect(page.locator(".stat").getByText("1/1", {exact: true})).toBeVisible();

  const another = await browser.newPage();
  try {
    await register(another);
    await another.getByRole("button", {name: "Saved events"}).click();
    await expect(another.getByText("No saved plans yet.")).toBeVisible();
  } finally {await another.close();}
});

test("unified Whisper voice button records audio, transcribes via /api/voice, and opens interactive plan details", async ({page}) => {
  await page.addInitScript(() => {
    class Recorder {
      static isTypeSupported() {return true;}
      mimeType = "audio/webm";
      state = "inactive";
      ondataavailable?: (event: {data: Blob}) => void;
      onstop?: () => void;
      start() {this.state = "recording";}
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({data: new Blob(["fixture audio"], {type: this.mimeType})});
        this.onstop?.();
      }
    }
    Object.defineProperty(window, "MediaRecorder", {value: Recorder});
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {value: async () => ({getTracks: () => [{stop() {}}]})});
  });
  await page.route("**/api/voice", async route => {
    expect(route.request().headers()["content-type"]).toBe("audio/webm");
    await route.fulfill({json: {transcript: "Plan a birthday"}});
  });
  await page.route("**/api/assistant", async route => {
    await route.fulfill({json: {
      mode: "tools",
      language: "en",
      provider: "groq",
      toolCalls: [{name: "create_event", args: {type: "Birthday"}}],
    }});
  });
  await page.goto("/");
  await page.getByRole("button", {name: "Start speaking"}).click();
  await expect(page.locator(".hero-waveform")).toBeVisible();
  await page.getByRole("button", {name: "Turn microphone off"}).click();
  await expect(page.getByRole("region", {name: "Interactive plan details"})).toBeVisible();
  await expect(page.locator("#draft-type")).toHaveValue("Birthday");
});

test("read-only /example showcase renders verified approved run", async ({page}) => {
  await page.goto("/example");
  await expect(page.getByRole("heading", {name: "Signal & Spark Hackathon"})).toBeVisible();
  await expect(page.getByText("Approved", {exact: true})).toBeVisible();
  await expect(page.getByText("₹65,000", {exact: true})).toBeVisible();
  await page.getByText(/Agent execution details/).click();
  await expect(page.getByRole("log", {name: "Agent activity"})).toContainText("The audit and deterministic checks passed.");
});

test("unified voice update bar executes Hinglish budget redistribution, undo, and persists after reload", async ({page}) => {
  const multiPlan = fixture();
  multiPlan.budget = {
    categories: [
      {id: "food", name: "Food", total: 3_000_000, contingency: false, items: [{id: "f1", name: "Catering", cost: 3_000_000}]},
      {id: "decor", name: "Decoration", total: 2_000_000, contingency: false, items: [{id: "d1", name: "Decor", cost: 2_000_000}]},
    ],
  };
  await seed(page, [{id: "v2-event", name: birthday.name, plan: multiPlan, versions: [], expenses: []}]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => { throw Object.assign(new Error("Permission denied"), {name: "NotAllowedError"}); },
    });
  });

  await page.route("**/api/assistant", async route => {
    const body = route.request().postDataJSON();
    const msg = String(body.message).toLowerCase();
    if (msg.includes("badhao")) {
      await route.fulfill({json: {
        mode: "tools",
        language: "hinglish",
        provider: "groq",
        toolCalls: [{name: "redistribute_budget", args: {fromCategory: "decoration", toCategory: "food", amount: 5000}}],
      }});
      return;
    }
    await route.fulfill({json: {
      mode: "tools",
      language: "en",
      provider: "groq",
      toolCalls: [{name: "undo_last_change", args: {steps: 1}}],
    }});
  });

  await page.goto("/");
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Garden Birthday/}).click();

  await page.getByRole("button", {name: "Voice update", exact: true}).first().click();
  await expect(page.getByRole("region", {name: "Voice assistant"}).getByRole("alert")).toContainText("Allow microphone access");

  const input = page.getByRole("textbox", {name: "Voice command"});
  await input.fill("Food ka budget 5000 badhao aur decoration ka kam karo");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(page.locator(".inline-tool-pill")).toContainText("Redistributing budget");
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹35,000");

  await page.reload();
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹35,000");

  await input.fill("Food ka budget 5000 badhao aur decoration ka kam karo");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹40,000");

  await page.getByRole("button", {name: "Undo last change"}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹35,000");
});

test("username and password accounts isolate saved events per user", async ({page}) => {
  const suffix = Date.now();
  const alice = `alice_${suffix}`;
  const bob = `bob_${suffix}`;
  await page.route("**/api/plan", route => {
    const {requirements} = route.request().postDataJSON();
    return route.fulfill({contentType: "application/x-ndjson", body: JSON.stringify({type: "result", plan: fixture(requirements)}) + "\n"});
  });

  await register(page, alice);

  await page.getByText("Use the event form").click();
  await page.getByRole("button", {name: "Sample: Birthday"}).click();
  await page.getByLabel("Event date").fill(birthday.date);
  await page.getByLabel("Event name").fill("Alice Birthday");
  await page.getByRole("button", {name: "Generate Event Plan"}).click();
  await expect(page.getByRole("heading", {name: "Alice Birthday"})).toBeVisible();

  await page.getByRole("button", {name: `Sign out (${alice})`}).click();
  await expect(page.getByRole("heading", {name: "Welcome back"})).toBeVisible();
  await register(page, bob);
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await expect(page.getByText("No saved plans yet.")).toBeVisible();

  await page.getByRole("button", {name: `Sign out (${bob})`}).click();
  await expect(page.getByRole("heading", {name: "Welcome back"})).toBeVisible();
  await page.getByLabel("Username").fill(alice);
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", {name: "Sign in", exact: true}).click();
  await expect(page.getByRole("button", {name: `Sign out (${alice})`})).toBeVisible();
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await expect(page.getByRole("button", {name: /Alice Birthday/})).toBeVisible();
});


test("anonymous access is rejected by the workspace and protected APIs", async ({page}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", {name: "Welcome back"})).toBeVisible();
  await expect(page.getByRole("textbox", {name: "Voice command"})).toHaveCount(0);
  const origin = new URL(page.url()).origin;
  expect((await page.request.get("/api/events")).status()).toBe(401);
  for (const route of ["events", "assistant", "plan", "voice"]) {
    const response = await page.request.post("/api/" + route, {headers: {origin}, data: {}});
    expect(response.status()).toBe(401);
  }
  await page.goto("/example");
  await expect(page.getByRole("heading", {name: "Welcome back"})).toBeVisible();
});
