import { z } from "zod";
import { dateString } from "@/lib/validation";
import { billingMonthLabel } from "./monthly-billing-calendar";

export const invoicePaymentNoteLimit = 1000;
export const invoiceSubjectLimit = 200;
export const invoiceEmailSubject = z
  .string()
  .trim()
  .max(invoiceSubjectLimit)
  .refine((s) => !/[\r\n]/.test(s));
export const invoiceEmailContentSchema = z.object({
  subject: invoiceEmailSubject,
  paymentInstructions: z.string().trim().max(invoicePaymentNoteLimit),
});
export type InvoiceEmailContent = z.infer<typeof invoiceEmailContentSchema>;

export function previouslyUnbilledSuggestion(
  billingMonth: string | null | undefined,
  issueDate: string,
) {
  // Dates on invoices are already Eastern business dates. Compare calendar months,
  // without converting them to instants or using the send date. Normal next-month
  // billing is not late billing; suggest the apology only after a two-month gap.
  if (
    !billingMonth ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth) ||
    !dateString.safeParse(issueDate).success ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(issueDate.slice(0, 7))
  )
    return null;
  const [billingYear, billingNumber] = billingMonth.split("-").map(Number);
  const [issueYear, issueNumber] = issueDate.slice(0, 7).split("-").map(Number);
  if (issueYear * 12 + issueNumber - (billingYear * 12 + billingNumber) < 2) return null;
  return `During a review of our records, we found emissions inspections from ${billingMonthLabel(billingMonth)} that were not included in our previous billing. Those inspections are included on the attached invoice. We apologize for the delay in billing. If you have any questions about the charges, please reply to this email.`;
}

export type PaymentNote = {
  text: string;
  editedSuggestion?: string;
  inserted?: { paragraph: string; start: number; separator: string };
};

export function addUnbilledNote(note: PaymentNote, paragraph: string): PaymentNote {
  if (
    note.editedSuggestion === paragraph ||
    note.text.split(/\n[ \t]*\n/).some((part) => part.trim() === paragraph)
  )
    return note;
  const separator =
    !note.text || note.text.endsWith("\n\n") ? "" : note.text.endsWith("\n") ? "\n" : "\n\n";
  return {
    text: note.text + separator + paragraph,
    inserted: { paragraph, separator, start: note.text.length + separator.length },
  };
}

export function editPaymentNote(note: PaymentNote, text: string): PaymentNote {
  if (!text.trim()) return { text };
  const inserted = note.inserted;
  if (!inserted || text === note.text) return { ...note, text };
  const end = inserted.start + inserted.paragraph.length;
  // Locate a single changed range using the shared prefix and suffix. Keep
  // ownership only if the edit was outside the inserted paragraph.
  let from = 0;
  while (from < note.text.length && from < text.length && note.text[from] === text[from]) from++;
  let oldEnd = note.text.length,
    newEnd = text.length;
  while (oldEnd > from && newEnd > from && note.text[oldEnd - 1] === text[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const start = oldEnd <= inserted.start ? inserted.start + newEnd - oldEnd : inserted.start;
  if (from <= inserted.start && oldEnd >= end && newEnd === from) return { text };
  if (oldEnd > inserted.start && from < end) return { text, editedSuggestion: inserted.paragraph };
  const before = text.slice(0, start),
    after = text.slice(start + inserted.paragraph.length);
  if (
    (!before || before.endsWith("\n\n")) &&
    (!after.trim() || after.startsWith("\n\n")) &&
    text.slice(start, start + inserted.paragraph.length) === inserted.paragraph
  )
    return { text, inserted: { ...inserted, start } };
  return { text, editedSuggestion: inserted.paragraph };
}

export function removeUneditedUnbilledNote(note: PaymentNote): PaymentNote {
  if (!note.inserted) return note;
  const { paragraph, start, separator } = note.inserted;
  const end = start + paragraph.length;
  const before = note.text.slice(0, start);
  const after = note.text.slice(end);
  // Keep a paragraph break between notes the sender wrote on either side.
  if (after.trim()) return { text: before + after.slice(2) };
  const original = before.endsWith(separator) ? before.slice(0, start - separator.length) : before;
  return { text: original + after };
}
