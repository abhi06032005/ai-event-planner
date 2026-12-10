import { expect, test, type Page } from "@playwright/test";
import { birthday, fixture } from "../fixtures";

async function register(page: Page, username = `test_${crypto.randomUUID().slice(0, 12)}`) {
  await page.goto("/");
  await page.getByRole("button", {name: "New here? Create account"}).click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", {exact: true}).fill("secret123");
  await page.getByRole("button", {name: "Create account", exact: true}).click();
  await expect(page.getByRole("button", {name: `Sign out (${username})`})).toBeVisible();
}
async function seed(page: Page, events: unknown[]) {
  for (const event of events) {
    const response = await page.request.post("/api/events", {headers: {origin: new URL(page.url()).origin}, data: {action: "import", event}});
    expect(response.ok()).toBeTruthy();
  }
}
async function stubMicrophone(page: Page) {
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
  await page.screenshot({path: "test-results/desktop.png", fullPage: true, caret: "initial"});
  await page.getByText("Use the event form").click();
  await expect(page.getByLabel("Budget amount")).toHaveValue("");
  await page.getByLabel("Event type").selectOption("Hackathon");
  await expect(page.getByLabel("Hackathon details")).toBeVisible();
  await page.getByLabel("Event type").selectOption("Birthday");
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
  await expect(page.getByText("Your updated plan is saved.", {exact: true})).toBeVisible();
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
        toolCalls: [{name: "create_event", args: {type: "Birthday", guests: 100, budget: 50000}}],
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
  await page.getByRole("textbox", {name: "Voice command"}).fill("Plan a birthday for 100 guests with a 20k budget");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(page.getByRole("region", {name: "Interactive plan details"})).toBeVisible();
  await page.getByRole("button", {name: "Tomorrow"}).click();
  await expect(page.getByLabel("Captured details")).toContainText("₹20,000");
  await page.getByRole("button", {name: "Generate plan"}).click();
  await expect(page.getByRole("heading", {name: "Birthday"})).toBeVisible();
  await expect(page.locator('[data-highlight-id="stat-budget"]')).toContainText("₹20,000");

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
  await stubMicrophone(page);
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
  await expect(page.getByRole("region", {name: "Voice assistant"}).getByRole("status")).toContainText("Listening");
  await page.getByRole("button", {name: "Turn microphone off"}).click();
  await expect(page.getByRole("region", {name: "Interactive plan details"})).toBeVisible();
  await expect(page.locator("#draft-type")).toHaveValue("Birthday");
});

test("voice and chat negotiate a budget before generating a revision", async ({page}) => {
  await stubMicrophone(page);
  const initial = fixture({...birthday, guests: 40, budget: 2_000_000});
  await seed(page, [{id: "negotiated-budget", name: "Budget Review", plan: initial, versions: [], expenses: []}]);
  await page.route("**/api/assistant", route => route.fulfill({json: {
    mode: "tools", language: "en", provider: "groq",
    toolCalls: [{name: "replan_event", args: {budget: 50000, request: "Raise the budget", confirmed: true}}],
  }}));
  await page.route("**/api/voice", route => route.fulfill({json: {transcript: "make it twenty two thousand"}}));
  const budgets: number[] = [];
  await page.route("**/api/plan", route => {
    const {previous, changes} = route.request().postDataJSON();
    budgets.push(changes.budget);
    const next = fixture({...previous.requirements, ...changes});
    next.version = previous.version + 1;
    return route.fulfill({contentType: "application/x-ndjson", body: JSON.stringify({type: "result", plan: next}) + "\n"});
  });
  await page.goto("/");
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Budget Review/}).click();
  const chat = page.getByRole("region", {name: "Voice assistant"});
  await chat.getByText("Options", {exact: true}).click();
  await chat.getByRole("button", {name: "Mute spoken replies"}).click();
  await chat.getByRole("textbox", {name: "Voice command"}).fill("Raise the total to 50k");
  await chat.getByRole("button", {name: "Send command"}).click();
  await expect(chat.getByRole("region", {name: "Budget limit"})).toBeVisible();
  expect(budgets).toEqual([]);
  await expect(page.locator('[data-highlight-id="stat-budget"]')).toContainText("₹20,000");
  await chat.getByRole("textbox", {name: "Voice command"}).fill("yes");
  await chat.getByRole("button", {name: "Send command"}).click();
  await expect(chat.getByRole("log")).toContainText("What total budget up to ₹50,000 should I use?");
  expect(budgets).toEqual([]);
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await chat.getByRole("button", {name: "Voice update"}).click();
  await chat.getByRole("button", {name: "Turn microphone off"}).click();
  await expect(page.getByRole("heading", {name: "Review proposed changes"})).toBeVisible();
  expect(budgets).toEqual([2_200_000]);
  await page.getByRole("button", {name: "Accept changes", exact: true}).click();
  await page.getByRole("navigation", {name: "Plan sections"}).getByRole("button", {name: "Overview", exact: true}).click();
  await expect(page.locator('[data-highlight-id="stat-budget"]')).toContainText("₹22,000");
  await page.reload();
  await expect(page.locator('[data-highlight-id="stat-budget"]')).toContainText("₹22,000");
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
  await expect(page.getByRole("region", {name: "Change checks"}).getByText("View checks", {exact: true})).toBeVisible();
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
  await page.getByLabel("Event type").selectOption("Birthday");
  await page.getByLabel("Budget amount").fill("20000");
  await page.getByLabel("Guest count").fill("40");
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
  await page.getByLabel("Password", {exact: true}).fill("secret123");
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

test("anonymous access shows compact feature cards and no sample plans at 390px", async ({page}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", err => pageErrors.push(err.message));
  page.on("console", msg => {
    const text = msg.text();
    if (msg.type() === "error" && !text.includes("401 (Unauthorized)")) consoleErrors.push(text);
  });

  await page.setViewportSize({width: 390, height: 844});
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.goto("/");
  await expect(page.getByRole("heading", {name: "Welcome back"})).toBeVisible();
  const password = page.getByLabel("Password", {exact: true});
  await page.getByRole("button", {name: "Show password"}).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", {name: "Hide password"}).click();
  await expect(password).toHaveAttribute("type", "password");

  await expect(page.getByLabel("Planning features")).toContainText("Set a limit and log spending.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await register(page);
  await expect(page.getByRole("heading", {name: "What are you planning?"})).toBeVisible();
  await expect(page.getByRole("link", {name: "Live example"})).toHaveCount(0);
  await expect(page.getByRole("group", {name: "Example prompts"})).toHaveCount(0);
  await page.getByText("Use the event form").click();
  await expect(page.getByLabel("Budget amount")).toHaveValue("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("Gemini pipeline progress, strict clarification UX, and quick-pick cards work end-to-end", async ({page}) => {
  let releasePlan!: () => void;
  const planGate = new Promise<void>(resolve => {
    releasePlan = resolve;
  });

  await page.route("**/api/assistant", async route => {
    const body = route.request().postDataJSON();
    const msg = String(body.message).toLowerCase();
    if (msg.includes("delete")) {
      await route.fulfill({json: {
        mode: "tools",
        language: "en",
        provider: "groq",
        toolCalls: [{name: "delete_task", args: {taskTitle: "Confirm"}}],
      }});
      return;
    }
    if (msg.includes("confirm venue")) {
      await route.fulfill({json: {
        mode: "tools",
        language: "en",
        provider: "groq",
        toolCalls: [{name: "complete_task", args: {taskTitle: "Confirm venue", completed: true}}],
      }});
      return;
    }
    await route.fulfill({json: {
      mode: "tools",
      language: "en",
      provider: "groq",
      toolCalls: [{name: "create_event", args: {type: "Birthday"}}],
    }});
  });

  await page.route("**/api/plan", async route => {
    const {requirements} = route.request().postDataJSON();
    await planGate;
    const at = new Date().toISOString();
    const activity = [
      {agent: "mastermind", kind: "started", status: "working", message: "Preparing brief.", at},
      {agent: "workhorse", kind: "completed", status: "completed", section: "budget", message: "Budget split ready.", at},
      {agent: "auditor", kind: "finalized", status: "completed", message: "The audit and deterministic checks passed.", at},
    ];
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: [...activity.map(a => ({type: "activity", activity: a})), {type: "result", plan: fixture(requirements)}]
        .map(ev => JSON.stringify(ev))
        .join("\n") + "\n",
    });
  });

  await page.goto("/");
  await page.getByRole("textbox", {name: "Voice command"}).fill("Plan a birthday");
  await page.getByRole("button", {name: "Send command"}).click();

  await expect(page.getByRole("log", {name: "Planning conversation"})).toContainText("what is the date, guest count and budget?");
  const quickPick = page.getByLabel("Quick-pick answer");
  await expect(quickPick).toContainText("When is the event?");
  await expect(page.getByRole("progressbar", {name: "Event brief progress"})).toHaveJSProperty("value", 25);

  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({width: 1280, height: 800});

  await quickPick.getByRole("button", {name: "Tomorrow"}).click();
  await expect(quickPick).toContainText("How many guests?");
  await quickPick.getByRole("button", {name: "100 guests"}).click();
  await expect(quickPick).toContainText("What’s the budget?");
  await page.locator("#quick-pick-input").fill("60000");
  await expect(quickPick).toContainText("Your brief is ready");

  await quickPick.getByRole("button", {name: "Generate plan"}).click();
  await expect(page.getByRole("progressbar", {name: "Plan generation progress"})).toBeVisible();
  await expect(page.getByText("Live draft and agent activity", {exact: true})).toBeVisible();

  releasePlan();
  await expect(page.getByRole("heading", {name: "Birthday"})).toBeVisible();

  // Seed a second task so delete_task hits ambiguous match and emits backend clarificationChoices
  const multiTaskPlan = fixture();
  multiTaskPlan.checklist.items.push({
    id: "task-venue",
    title: "Confirm venue",
    category: "Venue",
    deadline: birthday.date + "T08:00",
    priority: "medium",
    dependencies: [],
    activityId: "activity-setup",
    completed: false,
    locked: false,
  });
  await seed(page, [{id: "clarify-event", name: "Clarify Birthday", plan: multiTaskPlan, versions: [], expenses: []}]);
  await page.reload();
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Clarify Birthday/}).click();

  await page.getByRole("textbox", {name: "Voice command"}).fill("delete confirm");
  await page.getByRole("button", {name: "Send command"}).click();

  const heroClarification = page.getByLabel("Quick clarification choices");
  await expect(heroClarification).toBeVisible();
  await expect(heroClarification.getByRole("button", {name: "Confirm menu"})).toBeVisible();
  await heroClarification.getByRole("button", {name: "Confirm venue"}).click();
  await expect(page.getByRole("checkbox", {name: "Complete Confirm venue"})).toBeChecked();
  await page.getByRole("button", {name: "New plan", exact: true}).click();
  await expect(page.getByRole("heading", {name: "What are you planning?"})).toBeVisible();
  await expect(page.getByRole("log", {name: "Planning conversation"})).toHaveCount(0);
});

test("interactive guardrail check popups, confirmation modal, and 390px mobile checks work safely", async ({page}) => {
  const guardedPlan = fixture();
  guardedPlan.budget = {
    categories: [
      {id: "food", name: "Food", total: 3_000_000, contingency: false, items: [{id: "f1", name: "Catering", cost: 3_000_000}]},
      {id: "decor", name: "Decoration", total: 2_000_000, contingency: false, items: [{id: "d1", name: "Decor", cost: 2_000_000}]},
    ],
  };
  guardedPlan.checklist.items.push({
    id: "task-locked",
    title: "Lock photographer",
    category: "Media",
    deadline: birthday.date + "T08:30",
    priority: "high",
    dependencies: [],
    activityId: "activity-setup",
    completed: false,
    locked: true,
  });
  await seed(page, [{
    id: "guard-event",
    name: birthday.name,
    plan: guardedPlan,
    versions: [],
    expenses: [{id: "exp-1", name: "Catering deposit", categoryId: "food", date: birthday.date, amount: 1_500_000}],
  }]);

  await page.route("**/api/assistant", async route => {
    const body = route.request().postDataJSON();
    const msg = String(body.message).toLowerCase();
    if (msg.includes("overdraw")) {
      await route.fulfill({json: {
        mode: "tools", language: "en", provider: "groq",
        toolCalls: [{name: "redistribute_budget", args: {fromCategory: "decoration", toCategory: "food", amount: 50000}}],
      }});
      return;
    }
    if (msg.includes("locked")) {
      await route.fulfill({json: {
        mode: "tools", language: "en", provider: "groq",
        toolCalls: [{name: "delete_task", args: {taskTitle: "Lock photographer"}}],
      }});
      return;
    }
    if (msg.includes("safe transfer")) {
      await route.fulfill({json: {
        mode: "tools", language: "en", provider: "groq",
        toolCalls: [{name: "redistribute_budget", args: {fromCategory: "food", toCategory: "decoration", amount: 1000}}],
      }});
      return;
    }
    await route.fulfill({json: {
      mode: "tools", language: "en", provider: "groq",
      toolCalls: [{name: "redistribute_budget", args: {fromCategory: "decoration", toCategory: "food", amount: 20000}}],
    }});
  });

  await page.goto("/");
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Garden Birthday/}).click();

  const command = page.getByRole("textbox", {name: "Voice command"});

  // 1. Hard-blocked action auto-expands Guardrail verification details popover
  await command.fill("overdraw decoration");
  await page.getByRole("button", {name: "Send command"}).click();

  const guardrailStrip = page.getByRole("region", {name: "Change checks"});
  const blocked = guardrailStrip.getByText("Change blocked", {exact: true});
  await expect(blocked).toBeVisible();
  const checkDetails = guardrailStrip.getByLabel("Check details");
  await expect(checkDetails).toBeVisible();
  await expect(checkDetails).toContainText("Decoration only has ₹20,000");

  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({width: 1280, height: 800});

  await blocked.click();
  await expect(checkDetails).toBeHidden();
  await blocked.click();
  await expect(checkDetails).toBeVisible();
  await guardrailStrip.getByRole("button", {name: "Dismiss change checks"}).click();
  await expect(guardrailStrip).toHaveCount(0);

  // 2. Locked item protection blocks deletion
  await command.fill("delete locked photographer");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(checkDetails).toContainText("locked and protected from deletion");

  // 3. Soft-warning action opens Guardrail check confirmation dialog with Before/After impact
  await command.fill("deplete decoration");
  await page.getByRole("button", {name: "Send command"}).click();

  const modal = page.getByRole("dialog", {name: "Review changes"});
  await expect(modal).toBeVisible();
  await expect(modal).toContainText("Before");
  await expect(modal).toContainText("Food: ₹30,000 · Decoration: ₹20,000");
  await expect(modal).toContainText("After");
  await expect(modal).toContainText("Food: ₹50,000 · Decoration: ₹0");
  await expect(modal.getByLabel("Warnings")).toContainText("Category depletion");
  await expect(modal.getByRole("button", {name: "Cancel", exact: true})).toBeFocused();

  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({width: 1280, height: 800});

  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹30,000");

  // Confirming applies change and persists across reload
  await command.fill("deplete decoration");
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(modal).toBeVisible();
  await modal.getByRole("button", {name: "Confirm changes"}).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹50,000");

  await page.reload();
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹50,000");

  await command.fill("safe transfer");
  await page.getByRole("button", {name: "Send command"}).click();
  const viewChecks = guardrailStrip.getByText("View checks", {exact: true});
  await expect(viewChecks).toBeVisible();
  await expect(checkDetails).toBeHidden();
  await viewChecks.click();
  await expect(checkDetails).toContainText("Source category funds");
});

test("dashboard charts, overview analytics, agent check popups, and 390px tabs render without overflow", async ({page}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", err => pageErrors.push(err.message));

  const richPlan = fixture();
  richPlan.budget = {
    categories: [
      {id: "food", name: "Food", total: 2_500_000, contingency: false, items: [{id: "f1", name: "Catering", cost: 2_500_000}]},
      {id: "decor", name: "Decoration", total: 1_500_000, contingency: false, items: [{id: "d1", name: "Lighting", cost: 1_500_000}]},
      {id: "reserve", name: "Contingency", total: 1_000_000, contingency: true, items: [{id: "r1", name: "Buffer", cost: 1_000_000}]},
    ],
  };
  richPlan.schedule.items.push({
    id: "activity-cleanup",
    title: "Venue reset",
    start: birthday.date + "T12:00",
    end: birthday.date + "T13:00",
    phase: "cleanup",
    resource: "Ballroom",
    exclusive: true,
    capacity: 100,
    dependencies: ["activity-dinner"],
    locked: false,
    notes: "",
  });
  richPlan.checklist.items = [
    {id: "t1", title: "Confirm menu", category: "Food", deadline: birthday.date + "T09:00", priority: "high", dependencies: [], activityId: "activity-dinner", completed: true, locked: false},
    {id: "t2", title: "Test stage lights", category: "Decoration", deadline: birthday.date + "T09:30", priority: "medium", dependencies: [], activityId: "activity-setup", completed: false, locked: false},
    {id: "t3", title: "Pack teardown boxes", category: "Logistics", deadline: birthday.date + "T10:30", priority: "low", dependencies: [], activityId: "activity-cleanup", completed: false, locked: false},
  ];
  await seed(page, [{
    id: "rich-event",
    name: birthday.name,
    plan: richPlan,
    versions: [],
    expenses: [{id: "e1", name: "Deposit", categoryId: "food", date: birthday.date, amount: 1_000_000}],
  }]);

  await page.goto("/");
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Garden Birthday/}).click();

  // Overview analytics strip + Recharts + phase toggle + checklist ring
  await expect(page.getByLabel("Overview analytics")).toHaveCount(0);
  await page.getByText("Plan analytics", {exact: true}).click();
  const analytics = page.getByLabel("Overview analytics");
  await expect(analytics).toBeVisible();
  await expect(analytics.locator(".recharts-wrapper svg").first()).toBeVisible();
  await expect(analytics.getByRole("img", {name: "Completion ring 33%"})).toBeVisible();
  await analytics.getByRole("button", {name: "Cleanup (1)"}).click();
  await expect(analytics).toContainText("Venue reset");

  const quickTask = page.getByRole("region", {name: "Quick checklist"}).getByRole("checkbox", {name: "Complete Test stage lights"});
  await quickTask.check();
  await expect(page.locator('[data-highlight-id="stat-tasks"]')).toContainText("2/3");
  await quickTask.uncheck();

  // Overview AgentCheckStrip interactive popup & tab jump
  const overviewChecks = page.getByLabel("Plan checks");
  await expect(overviewChecks.getByRole("button", {name: /Budget Balance/})).toBeHidden();
  await overviewChecks.getByText("Plan checks", {exact: true}).click();
  await overviewChecks.getByRole("button", {name: /Budget Balance/}).click();
  const budgetDetails = overviewChecks.getByRole("region", {name: "Budget Balance details"});
  await expect(budgetDetails).toBeVisible();
  await expect(budgetDetails).toContainText("Exact ₹50,000 budget allocation verified");
  await expect(budgetDetails).toContainText("Recorded expenses: ₹10,000");
  await budgetDetails.getByRole("button", {name: "Jump to Budget"}).click();

  // Budget tab: Donut + Planned vs Actual BarChart + Category utilization bars
  const budgetCharts = page.locator(".dashboard .recharts-wrapper svg");
  await expect(budgetCharts).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    const box = await budgetCharts.nth(i).boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(100);
    expect(box?.height ?? 0).toBeGreaterThan(100);
  }
  const utilization = page.getByLabel("Category utilization");
  await expect(utilization).toContainText("Actual ₹10,000 of ₹25,000");
  await utilization.getByRole("button", {name: /Food/}).click();
  await expect(page.getByRole("button", {name: "Clear focus: Food"})).toBeVisible();

  // Schedule tab: Room Exclusivity check popup + Escape close + phase filters
  await page.getByRole("button", {name: "Schedule", exact: true}).click();
  const scheduleChecks = page.getByLabel("Schedule verification checks");
  await scheduleChecks.getByText("Schedule verification checks", {exact: true}).click();
  await scheduleChecks.getByRole("button", {name: /Room Exclusivity/}).click();
  await expect(scheduleChecks.getByRole("region", {name: "Room Exclusivity details"})).toContainText("Zero exclusive room conflicts");
  await page.keyboard.press("Escape");
  await expect(scheduleChecks.getByRole("region", {name: "Room Exclusivity details"})).toHaveCount(0);
  await page.getByRole("group", {name: "Filter schedule by phase"}).getByRole("button", {name: "Cleanup (1)"}).click();
  await expect(page.locator(".dashboard")).toContainText("Venue reset");

  // Risks & audit tab: PlanEvidence summary cards + Audit & guardrail checks
  await page.getByRole("button", {name: "Risks & audit"}).click();
  await expect(page.getByText("Deterministic checks", {exact: true})).toBeVisible();
  await expect(page.getByText("All rules passed")).toBeVisible();
  await expect(page.getByLabel("Audit & guardrail checks")).toBeVisible();

  // 390px mobile zero-overflow check across every primary dashboard tab
  await page.setViewportSize({width: 390, height: 844});
  for (const tabName of ["Overview", "Budget", "Schedule", "Checklist", "Risks & audit"] as const) {
    await page.getByRole("navigation", {name: "Plan sections"}).getByRole("button", {name: tabName, exact: true}).click();
    if (tabName === "Overview") {
      const checks = page.getByLabel("Plan checks");
      await checks.getByText("Plan checks", {exact: true}).click();
      await checks.getByRole("button", {name: /Audit Status/}).click();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  }
  expect(pageErrors).toEqual([]);
});
