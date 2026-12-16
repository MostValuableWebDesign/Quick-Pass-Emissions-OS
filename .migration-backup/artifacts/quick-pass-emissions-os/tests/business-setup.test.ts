import { describe, expect, it } from "vitest";
import {
  BRAND_THEMES,
  CERTIFICATE_LIMITATION,
  formatTestPrice,
  nextStep,
  previousStep,
  requiredComplete,
  resumeStep,
  setupSteps,
  stepAvailable,
} from "@/modules/setup/catalog";
import { certificateStationHash } from "@/lib/tenancy/scope";

const required = ["business", "stations", "hours", "pricing", "extras"];

describe("business setup path", () => {
  it("keeps the required path short and adds only chosen areas before review", () => {
    expect(setupSteps([])).toEqual([...required, "review"]);
    expect(setupSteps(["branding", "billing", "unknown"])).toEqual([
      ...required,
      "billing",
      "branding",
      "review",
    ]);
  });
  it("resumes at the first unsaved step and never skips required steps", () => {
    expect(resumeStep(["business", "stations"], [])).toBe("hours");
    expect(stepAvailable("review", ["business", "stations"], [])).toBe(false);
    expect(stepAvailable("hours", ["business", "stations"], [])).toBe(true);
    expect(stepAvailable("billing", required, ["billing"])).toBe(true);
    expect(stepAvailable("billing", required, [])).toBe(false);
    expect(requiredComplete(required)).toBe(true);
    expect(requiredComplete(required.slice(0, 4))).toBe(false);
  });
  it("moves forward and back through chosen steps", () => {
    expect(nextStep("extras", ["staff"])).toBe("staff");
    expect(nextStep("staff", ["staff"])).toBe("review");
    expect(previousStep("review", ["staff"])).toBe("staff");
    expect(previousStep("business", [])).toBeNull();
  });
  it("formats test prices", () => {
    expect(formatTestPrice(2000)).toBe("$20");
    expect(formatTestPrice(2250)).toBe("$22.50");
  });
});

describe("brand presets", () => {
  // WCAG relative luminance contrast against white text.
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (hex: string) => 1.05 / (luminance(hex) + 0.05);
  it.each(Object.entries(BRAND_THEMES))("%s keeps white text at AA contrast", (_, theme) => {
    for (const color of [theme.navBg, theme.navActive, theme.action, theme.actionHover])
      expect(contrast(color)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("certificate station", () => {
  it("uses the designated station for an onboarded business", () => {
    expect(certificateStationHash(false, ["a", "b"], "b")).toBe("b");
    expect(certificateStationHash(false, ["a"], "b")).toBeNull();
    expect(certificateStationHash(false, ["a", "b"], null)).toBeNull();
    expect(CERTIFICATE_LIMITATION).toContain("one connected station per business");
  });
});
