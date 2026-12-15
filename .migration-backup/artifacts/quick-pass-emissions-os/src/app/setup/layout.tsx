import type { Metadata } from "next";
import { DefaultColorMode } from "@/components/setup/default-color-mode";
import { brandCss, businessBrand } from "@/modules/setup/branding";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up your business" };

export default async function SetupLayout({ children }: { children: React.ReactNode }) {
  const brand = await businessBrand().catch(() => null);
  const css = brandCss(brand?.theme ?? null);
  return (
    <>
      {css && <style data-business-theme={brand?.theme ?? ""}>{css}</style>}
      <DefaultColorMode mode={brand?.colorMode ?? null} />
      {children}
    </>
  );
}
