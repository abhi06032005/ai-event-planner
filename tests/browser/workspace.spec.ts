import { expect, test } from "@playwright/test";
import { birthday, fixture } from "../fixtures";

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
  await expect(page.getByText("Database connected")).toBeVisible();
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
  await expect(page.getByText("Database connected")).toBeVisible();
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
  await expect(page.getByRole("region", {name: "Voice assistant"})).toHaveAttribute("data-agent", "auditor");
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
  await page.addInitScript(events => {
    if (localStorage.getItem("eventpilot.events.v1") === null) localStorage.setItem("eventpilot.events.v1", JSON.stringify(events));
  }, [
    {id: "first", name: birthday.name, plan: newer, versions: [prior], expenses: [{id: "deposit", name: "Deposit", categoryId: "food", date: birthday.date, amount: 50000}]},
    {id: "second", name: "Park Wedding", plan: wedding, versions: [], expenses: []},
  ]);
  await page.goto("/");
  await expect(page.getByText("Database connected")).toBeVisible();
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
  await expect(page.getByText("Database connected")).toBeVisible();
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

test("speech-driven plan, checklist progress, reload and session isolation", async ({page, browser}) => {
  await page.addInitScript(() => {
    class Recognition {
      onresult?: (event: {results: Array<{isFinal: boolean; 0: {transcript: string}}>}) => void;
      start() {
        window.dispatchEvent(new Event("test-listening"));
        window.addEventListener("test-speech", event => this.onresult?.({
          results: [{isFinal: true, 0: {transcript: (event as CustomEvent<string>).detail}}],
        }), {once: true});
      }
      abort() {}
    }
    Object.defineProperty(window, "SpeechRecognition", {value: Recognition});
    Object.defineProperty(window.speechSynthesis, "speak", {value: (utterance: SpeechSynthesisUtterance) => {
      setTimeout(() => utterance.dispatchEvent(new Event("end")), 20);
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
  await expect(page.getByText("Database connected")).toBeVisible();
  const crew = page.getByRole("region", {name: "Meet the crew"});
  await expect(crew.getByRole("button")).toHaveCount(3);
  await crew.getByRole("button", {name: /Workhorse/}).click();
  await expect(page.locator(".voice-reply")).toContainText("Workhorse here!");
  await expect(page.getByRole("region", {name: "Voice assistant"})).toHaveAttribute("data-agent", "workhorse");
  await page.getByRole("button", {name: "Start speaking"}).click();
  const speak = async (text: string) => {
    await expect(page.locator(".voice-status")).toHaveText("Listening");
    await page.evaluate(text => window.dispatchEvent(new CustomEvent("test-speech", {detail: text})), text);
  };
  await speak("Plan a birthday");
  await expect(page.locator(".voice-reply")).toContainText("When is the event");
  await expect(page.locator(".draft-fields .field-filled")).toContainText("Birthday");
  await expect(page.locator(".draft-fields .field-next")).toContainText("Date");
  await speak("tomorrow");
  await expect(page.locator(".voice-reply")).toContainText("How many guests");
  await expect(page.getByRole("region", {name: "Voice assistant"})).toHaveAttribute("data-agent", "workhorse");
  await speak("one hundred");
  await expect(page.locator(".voice-reply")).toContainText("total budget");
  await speak("fifty thousand rupees");
  await expect(page.locator(".voice-reply")).toContainText("Say generate");
  await speak("name Voice Birthday");
  await speak("generate");
  await expect(page.getByRole("heading", {name: "Voice Birthday"})).toBeVisible();
  await expect(page.locator('.agent-stage[data-agent="mastermind"]')).toContainText("Mastermind here");
  await expect(page.locator('.agent-stage[data-agent="workhorse"]')).toContainText("Hard hat on");
  await expect(page.locator('.agent-stage[data-agent="auditor"]')).toContainText("Magnifier out");
  await speak("complete task confirm menu");
  await expect(page.getByRole("checkbox", {name: "Complete Confirm menu"})).toBeChecked();
  await expect(page.getByText("Database connected")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", {name: "Voice Birthday"})).toBeVisible();
  await expect(page.locator(".stat").getByText("1/1", {exact: true})).toBeVisible();
  const another = await browser.newPage();
  try {
    await another.goto(page.url());
    await expect(another.getByText("Database connected")).toBeVisible();
    await another.getByRole("button", {name: "Saved events"}).click();
    await expect(another.getByText("No saved plans yet.")).toBeVisible();
  } finally {await another.close();}
});

test("recording fallback lets users review a transcript before sending it", async ({page}) => {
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
  await page.goto("/");
  await expect(page.getByText("Database connected")).toBeVisible();
  await page.getByRole("button", {name: "Show voice commands"}).click();
  await page.getByRole("button", {name: "Record a voice message"}).click();
  await expect(page.locator(".voice-status")).toContainText("Recording");
  await page.getByRole("button", {name: "Send recording"}).click();
  await expect(page.getByRole("textbox", {name: "Voice command", exact: true})).toHaveValue("Plan a birthday");
  await expect(page.locator(".draft-fields")).toHaveCount(0);
  await page.getByRole("button", {name: "Send command"}).click();
  await expect(page.locator(".draft-fields .field-filled")).toContainText("Birthday");
});

test("read-only /example showcase renders verified approved run", async ({page}) => {
  await page.goto("/example");
  await expect(page.getByRole("heading", {name: "Signal & Spark Hackathon"})).toBeVisible();
  await expect(page.getByText("Approved", {exact: true})).toBeVisible();
  await expect(page.getByText("₹65,000", {exact: true})).toBeVisible();
  await expect(page.getByRole("log", {name: "Agent activity"})).toContainText("The audit and deterministic checks passed.");
  await expect(page.getByRole("button", {name: "Open voice assistant"})).toBeVisible();
});

test("V2 floating voice assistant executes Hinglish budget redistribution, undo, confirmation, and persists after reload", async ({page}) => {
  const multiPlan = fixture();
  multiPlan.budget = {
    categories: [
      {id: "food", name: "Food", total: 3_000_000, contingency: false, items: [{id: "f1", name: "Catering", cost: 3_000_000}]},
      {id: "decor", name: "Decoration", total: 2_000_000, contingency: false, items: [{id: "d1", name: "Decor", cost: 2_000_000}]},
    ],
  };
  await page.addInitScript(events => {
    if (localStorage.getItem("eventpilot.events.v1") === null) {
      localStorage.setItem("eventpilot.events.v1", JSON.stringify(events));
    }
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => { throw Object.assign(new Error("Permission denied"), {name: "NotAllowedError"}); },
    });
  }, [{id: "v2-event", name: birthday.name, plan: multiPlan, versions: [], expenses: []}]);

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
    if (msg.includes("undo")) {
      await route.fulfill({json: {
        mode: "tools",
        language: "en",
        provider: "gemini",
        toolCalls: [{name: "undo_last_change", args: {steps: 1}}],
      }});
      return;
    }
    await route.fulfill({json: {
      mode: "tools",
      language: "en",
      provider: "gemini",
      toolCalls: [{name: "complete_task", args: {taskTitle: "confirm menu", completed: true}}],
    }});
  });

  await page.goto("/");
  await expect(page.getByText("Database connected")).toBeVisible();
  await page.getByRole("navigation", {name: "Workspace"}).getByRole("button", {name: /Saved events/}).click();
  await page.getByRole("button", {name: /Garden Birthday/}).click();

  await page.getByRole("button", {name: "Open voice assistant"}).click();
  await page.getByRole("button", {name: "Start voice command"}).click();
  await expect(page.getByRole("region", {name: "Voice assistant conversation"}).getByRole("alert")).toContainText("Allow microphone access");

  const input = page.getByRole("textbox", {name: "Assistant text input"});
  await input.fill("Food ka budget 5000 badhao aur decoration ka kam karo");
  await page.getByRole("button", {name: "Submit assistant text"}).click();
  await expect(page.locator(".vf-tool-card")).toContainText("redistribute_budget");
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹35,000");

  await page.reload();
  await page.getByRole("button", {name: "Budget", exact: true}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹35,000");

  await page.getByRole("button", {name: "Open voice assistant"}).click();
  await input.fill("Food ka budget 5000 badhao aur decoration ka kam karo");
  await page.getByRole("button", {name: "Submit assistant text"}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹40,000");

  await input.fill("Undo the last change");
  await page.getByRole("button", {name: "Submit assistant text"}).click();
  await expect(page.locator('[data-highlight-id="budget-cat-food"]')).toContainText("₹35,000");
});

test("hero Start speaking automatically falls back to Groq Whisper mode when browser SpeechRecognition emits network error", async ({page}) => {
  await page.addInitScript(() => {
    class NetworkFailRecognition {
      onerror?: (event: {error: string}) => void;
      start() { setTimeout(() => this.onerror?.({error: "network"}), 20); }
      abort() {}
    }
    class Recorder {
      static isTypeSupported() { return true; }
      mimeType = "audio/webm";
      state = "inactive";
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; }
    }
    Object.defineProperty(window, "SpeechRecognition", {value: NetworkFailRecognition});
    Object.defineProperty(window, "MediaRecorder", {value: Recorder});
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {value: async () => ({getTracks: () => [{stop() {}}]})});
  });

  await page.goto("/");
  await expect(page.getByText("Database connected")).toBeVisible();
  await page.getByRole("button", {name: "Start speaking"}).click();
  await expect(page.getByRole("region", {name: "Voice assistant conversation"})).toBeVisible();
  await expect(page.locator(".voice-reply")).toContainText("Groq Whisper voice mode");
  await expect(page.getByText("Live speech could not connect")).toHaveCount(0);
});

