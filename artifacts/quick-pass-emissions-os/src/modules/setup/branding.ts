import { db } from "@/lib/db";
import {
  quickPassIssuerProfile,
  type InvoiceIssuerProfile,
} from "@/modules/finance/invoice-document";
import { BRAND_THEMES, isBrandTheme, type BrandThemeKey, type ColorMode } from "./catalog";
export { formatTestPrice } from "./catalog";

export const QUICK_PASS_BUSINESS_ID = "quick-pass";
/** Quick Pass keeps its original price estimate ($20 per paid Pass/Fail test). */
export const DEFAULT_TEST_PRICE_CENTS = 2000;

export type BusinessBrand = {
  name: string;
  /** Quick Pass shows its logo; every other business shows its own name as a wordmark. */
  wordmark: boolean;
  theme: BrandThemeKey | null;
  colorMode: ColorMode | null;
};

/** Current business's brand (scoped read). */
export async function businessBrand(): Promise<BusinessBrand> {
  const business = await db.business.findFirst({
    select: { id: true, name: true, brandTheme: true, defaultColorMode: true },
  });
  const quickPass = !business || business.id === QUICK_PASS_BUSINESS_ID;
  return {
    name: quickPass ? "Quick Pass Emissions" : business.name,
    wordmark: !quickPass,
    theme: !quickPass && isBrandTheme(business.brandTheme) ? business.brandTheme : null,
    colorMode:
      !quickPass && ["system", "light", "dark"].includes(business.defaultColorMode ?? "")
        ? (business.defaultColorMode as ColorMode)
        : null,
  };
}

/** CSS variables for a vetted preset (light and dark). Values come only from the catalog. */
export function brandCss(theme: BrandThemeKey | null) {
  if (!theme) return "";
  const t = BRAND_THEMES[theme];
  return [
    `:root{--brand:${t.navBg};--action:${t.action};--action-hover:${t.actionHover};--focus:${t.action};--link:${t.actionHover};--primary:${t.actionHover};--nav-bg:${t.navBg};--nav-active:${t.navActive};--nav-hover:${t.actionHover};--nav-accent:${t.accentText};--chart-blue:${t.action};}`,
    `.dark{--brand:${t.accentText};--action:${t.action};--action-hover:${t.actionHover};--focus:${t.accentText};--link:${t.accentText};--primary:${t.accentText};--nav-bg:${t.darkNavBg};--nav-active:${t.darkNavActive};--nav-hover:${t.darkNavBg};--nav-accent:${t.accentText};}`,
  ].join("\n");
}

/** Price per paid test used by revenue estimates for the current business. */
export async function testPriceCents() {
  const business = await db.business.findFirst({ select: { testPriceCents: true } });
  return business?.testPriceCents ?? DEFAULT_TEST_PRICE_CENTS;
}

/**
 * The issuer printed on dealership invoices. Quick Pass keeps its original masthead; a
 * business onboarded through setup uses its own name, contact details and color preset.
 */
export async function invoiceIssuerProfile(): Promise<InvoiceIssuerProfile> {
  const business = await db.business.findFirst({
    select: {
      id: true,
      name: true,
      address: true,
      phone: true,
      contactEmail: true,
      website: true,
      brandTheme: true,
      setup: { select: { answers: true } },
    },
  });
  if (!business || business.id === QUICK_PASS_BUSINESS_ID) return quickPassIssuerProfile;
  const theme = isBrandTheme(business.brandTheme) ? BRAND_THEMES[business.brandTheme] : null;
  const payments = ((business.setup?.answers ?? {}) as Record<string, unknown>).payments as
    { checkPayableTo?: string } | undefined;
  return {
    name: business.name,
    tagline: "Emissions Testing Services",
    address: business.address.replace(/\s*\n\s*/g, ", "),
    contactLine: [business.phone, business.contactEmail, business.website]
      .filter(Boolean)
      .join("  ·  "),
    navy: theme?.navBg ?? "#262a2e",
    accent: theme?.action ?? "#4f5b66",
    checkPayableTo: payments?.checkPayableTo || undefined,
  };
}
