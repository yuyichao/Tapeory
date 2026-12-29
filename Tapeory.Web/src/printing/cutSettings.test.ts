import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { CUT_MODE_SETTINGS } from "../api/printJobs";
import { describeCutSettings, fitCutSettings } from "./CutSettingsFields";

describe("cut settings", () => {
  it("keeps to what another printer can do", () => {
    const cut = { cutEvery: 200, halfCut: true, cutMarks: false, afterLast: "Keep" } as const;

    expect(fitCutSettings(cut, { maxCutEvery: 99, halfCut: false, afterLast: ["Cut", "Feed"] })).toEqual({
      cutEvery: 99,
      halfCut: false,
      cutMarks: false,
      afterLast: "Cut",
    });
  });

  it("says in a few words how a job was cut", () => {
    const t = i18n.getFixedT("en");

    expect(describeCutSettings({ ...CUT_MODE_SETTINGS.HalfCut, cutEvery: 3 }, t)).toBe(
      "Cut off after every 3 labels · Half cut between labels · After the last label: Feed out and cut off",
    );
    expect(describeCutSettings(CUT_MODE_SETTINGS.ChainPrinting, t)).toContain("Cut off after every label");
  });
});
