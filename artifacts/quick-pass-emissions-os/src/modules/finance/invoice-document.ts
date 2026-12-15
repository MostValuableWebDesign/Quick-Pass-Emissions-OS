import { z } from "zod";

export const invoiceDocumentPalette = {
  navy: "#00345b",
  blue: "#0078bd",
  text: "#343b3f",
  muted: "#586166",
  line: "#d8e2eb",
  soft: "#f5f8fb",
} as const;

export const invoiceIssuer = {
  name: "Quick Pass Emissions",
  address: "1185 Old Salem Rd. SE, Conyers, GA 30094",
  email: "qpemissions@gmail.com",
  website: "quickpassemissions.com",
} as const;

/** Who issues an invoice and its masthead colors. Quick Pass keeps its original masthead. */
export type InvoiceIssuerProfile = {
  name: string;
  tagline: string;
  address: string;
  contactLine: string;
  navy: string;
  accent: string;
  checkPayableTo?: string;
};
export const quickPassIssuerProfile: InvoiceIssuerProfile = {
  name: invoiceIssuer.name,
  tagline: "Emissions Testing Services For Dealership Partners",
  address: invoiceIssuer.address,
  contactLine: `${invoiceIssuer.email}  ·  ${invoiceIssuer.website}`,
  navy: invoiceDocumentPalette.navy,
  accent: invoiceDocumentPalette.blue,
};

export function invoiceLineDescription(description: string) {
  return description
    .replace(/\n(?:Inspection details|Vehicle VINs):\n?/g, "\n")
    .replace(/^(?:Test ID|Certificate):[^\n·]*·\s*/gm, "")
    .trim();
}

export const invoiceSnapshotSchema = z.object({
  name: z.string(),
  code: z.string().default(""),
  billingAddress: z.string(),
  phone: z.string().default(""),
  termsDays: z.number().int().min(0).max(365),
  termsReference: z.string(),
  contacts: z
    .array(
      z.object({
        name: z.string(),
        email: z.string().default(""),
        phone: z.string().default(""),
        purpose: z.string().default(""),
      }),
    )
    .default([]),
});

export type InvoicePdfDetails = {
  number: string;
  status: string;
  issueDate: string;
  billingMonth?: string | null;
  dueDate: string;
  snapshot: z.infer<typeof invoiceSnapshotSchema>;
  notes: string;
  demo: boolean;
  lines: {
    date: string;
    description: string;
    quantity: number;
    unitCents: number;
    amountCents: number;
  }[];
  subtotalCents: number;
  taxBps: number;
  taxCents: number;
  totalCents: number;
  paidCents: number;
  remainingCents: number;
  paymentUrl?: string;
  issuer?: InvoiceIssuerProfile;
};
