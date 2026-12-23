import { z } from "zod";
import type { Login } from "../identity/account";
import { additional, issue, mine, isolated, staffInvite } from "./access";
import { activate, activateLocation, completeLater } from "./provision";
import {
  adjudicate,
  attest,
  discardEdit,
  autosave,
  location,
  queue,
  resume,
  save,
} from "./wizard";

// Only fixed commands. Every handler re-reads session proof, subject and
// authority. No user-specified identity, provisioning state or business ID.
export async function setup(key: Login, input: Record<string, unknown>) {
  isolated();
  const { intent, ...data } = input;
  switch (intent) {
    case "staff":
      return staffInvite(key, data);
    case "mine":
      return mine(key);
    case "resume":
      return resume(key, z.strictObject({ id: z.uuid() }).parse(data).id);
    case "additional":
      return additional(key, data);
    case "checkpoint":
      return autosave(key, data);
    case "discard":
      return discardEdit(key, data);
    case "save":
      return save(key, data);
    case "later":
      return completeLater(key, data);
    case "activate":
      return activate(key, data);
    case "location":
      return location(key, data);
    case "bind":
      return activateLocation(key, data);
    case "issue":
      return issue(key, data);
    case "queue":
      return queue(key);
    case "attest":
      return attest(key, data);
    case "review":
      return adjudicate(key, data);
    default:
      throw Error("Unavailable");
  }
}
