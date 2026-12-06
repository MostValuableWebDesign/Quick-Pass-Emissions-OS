import type { Metadata } from "next";
import { Providers } from "@/components/providers";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: "Emissions OS", template: "%s | Emissions OS" },
  description: "Business operations workspace",
  icons: { icon: "/emissions-os-icon.svg", apple: "/emissions-os-icon.svg" },
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
