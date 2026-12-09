import { describe, expect, it } from "vitest";
import { intakeDetails, spokenAmount, spokenDate, spokenNumber, spokenTime, starterDetails } from "../lib/voice/interpret";

describe("Voice interpretation", () => {
  it("parses western and Indian spoken amounts in integer minor units", () => {
    expect(spokenAmount("one lakh fifty thousand rupees")).toBe(15_000_000);
    expect(spokenAmount("one hundred and fifty dollars")).toBe(15_000);
    expect(spokenAmount("₹50,000")).toBe(5_000_000);
    expect(spokenNumber("fifty point two five")).toBe(50.25);
    expect(spokenAmount("a lot")).toBeNaN();
  });
  it("handles relative dates, spoken ordinals, and invalid calendar dates", () => {
    expect(spokenDate("tomorrow", "2029-12-31")).toBe("2030-01-01");
    expect(spokenDate("May twentieth", "2029-02-20")).toBe("2029-05-20");
    expect(spokenDate("the twenty-first of April", "2029-05-01")).toBe("2030-04-21");
    expect(spokenDate("February 30", "2029-01-01")).toBe("");
    expect(spokenTime("seven p.m.")).toBe("19:00");
    expect(spokenTime("18:30")).toBe("18:30");
    expect(spokenTime("14 pm")).toBe("");
  });
  it("extracts an event type, date, guest count and budget from one command", () => {
    expect(starterDetails("Plan a birthday tomorrow for one hundred guests with a budget of 50,000 rupees")).toEqual({
      type: "Birthday", date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), guests: 100, budget: 5_000_000,
    });
  });
});


describe("Fast event intake", () => {
  it("captures a partial event even with the amount before the word budget", () => {
    expect(intakeDetails("50 guests birthday party 5000 rs budget")).toEqual({type: "Birthday", guests: 50, budget: 500000});
  });
  it("accepts a date-only answer to an existing draft", () => {
    expect(intakeDetails("tomorrow", {type: "Birthday", guests: 50, budget: 500000}, "2026-12-09")).toEqual({date: "2026-12-10"});
  });
  it("does not treat navigation or cancellation as intake", () => {
    expect(intakeDetails("show birthday for 50 guests")).toBeUndefined();
    expect(intakeDetails("cancel birthday for 50 guests")).toBeUndefined();
  });
});
