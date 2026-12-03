import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deriveMeetupCardVisualPhase,
  deriveMeetupCountdownPhase,
  formatMeetupCountdownParts,
  meetupCardSurfaceStyle,
  resolveMeetupTargetMs,
} from "./chatMeetupStory";

describe("chatMeetupStory", () => {
  const REF_NOW = Date.parse("2026-08-01T14:00:00");

  it("resolveMeetupTargetMs prefers meetup payload", () => {
    const ms = resolveMeetupTargetMs(
      { sport: "Run", date: "2026-08-09", time: "10:00", location: "Cassis", status: "confirmed", confirmed_at: "x" },
      { id: "1", scheduled_at: "2026-01-01T12:00:00Z" } as never,
    );
    expect(ms).toBe(new Date("2026-08-09T10:00:00").getTime());
  });

  describe("deriveMeetupCountdownPhase", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(REF_NOW));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("detects future countdown", () => {
      const target = new Date("2026-08-03T10:00:00").getTime();
      expect(deriveMeetupCountdownPhase(REF_NOW, target)).toBe("countdown");
    });

    it("detects today on the same calendar day", () => {
      const target = new Date("2026-08-01T16:00:00").getTime();
      expect(deriveMeetupCountdownPhase(REF_NOW, target)).toBe("today");
    });

    it("detects past", () => {
      expect(deriveMeetupCountdownPhase(REF_NOW, REF_NOW - 1000)).toBe("past");
    });

    it("reste today avant minuit le jour J", () => {
      const now = Date.parse("2026-08-01T23:30:00");
      vi.setSystemTime(new Date(now));
      const target = new Date("2026-08-01T23:45:00").getTime();
      expect(deriveMeetupCountdownPhase(now, target)).toBe("today");
    });

    it("passe en countdown après le changement de jour (23h → lendemain)", () => {
      const now = Date.parse("2026-08-01T23:30:00");
      vi.setSystemTime(new Date(now));
      const target = new Date("2026-08-02T00:30:00").getTime();
      expect(deriveMeetupCountdownPhase(now, target)).toBe("countdown");
    });
  });

  it("formatMeetupCountdownParts splits remaining time", () => {
    const target = REF_NOW + (2 * 24 * 60 + 3 * 60 + 5) * 60_000;
    expect(formatMeetupCountdownParts(REF_NOW, target)).toEqual({ days: 2, hours: 3, minutes: 5 });
  });

  it("deriveMeetupCardVisualPhase follows intention → proposed → accepted", () => {
    expect(
      deriveMeetupCardVisualPhase({ hasAcceptedProposal: false, hasActiveSlot: false }),
    ).toBe("intention");
    expect(
      deriveMeetupCardVisualPhase({ hasAcceptedProposal: false, hasActiveSlot: true }),
    ).toBe("proposed");
    expect(
      deriveMeetupCardVisualPhase({ hasAcceptedProposal: true, hasActiveSlot: true }),
    ).toBe("accepted");
  });

  it("meetupCardSurfaceStyle returns distinct surfaces per phase", () => {
    const intention = meetupCardSurfaceStyle("intention");
    const accepted = meetupCardSurfaceStyle("accepted");
    expect(intention.borderColor).not.toBe(accepted.borderColor);
  });
});
