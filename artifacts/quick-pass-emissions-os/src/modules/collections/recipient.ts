import { z } from "zod";

export function emailAddress(value: string | null | undefined) {
  const result = z.email().max(254).safeParse(value?.trim().toLowerCase());
  return result.success ? result.data : undefined;
}

export function collectionMailRecipient(
  contacts: readonly { email: string }[],
  dealershipEmail: string | null | undefined,
) {
  return (
    contacts.map((contact) => emailAddress(contact.email)).find(Boolean) ??
    emailAddress(dealershipEmail)
  );
}
