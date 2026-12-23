import { PrismaClient } from "@prisma/client";
import { systemDb } from "./system-db";
import { syntheticDatabase } from "@/modules/gcaf/independent/boundary";

export const budgets = {
  login: 3,
  accounts: 3,
  request: 5,
  provider: 2,
  queue: 2,
  delivery: 2,
  payer: 2,
  setup: 2,
} as const;
export type Service = keyof typeof budgets;
const clients = new Map<Service, { uri: string; client: PrismaClient }>();
export function isolatedRoles() {
  if (process.env.QP_RECOVERY_QUARANTINE) throw Error("Recovery quarantine");
  const mode = process.env.QP_SERVICE_MODE;
  if (!mode) {
    if (
      Object.keys(budgets).some(
        (name) => process.env["QP_" + name.toUpperCase() + "_URL"],
      )
    )
      throw Error("Missing service mode");
    return false;
  }
  if (
    mode !== "restricted" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.EXPECTED_DATABASE_ID ||
    !["test", "development"].includes(process.env.NODE_ENV ?? "")
  )
    throw Error("Restricted drill required");
  return true;
}
export function serviceUrl(service: Service) {
  const db = process.env.DATABASE_URL,
    url = process.env["QP_" + service.toUpperCase() + "_URL"];
  if (
    !isolatedRoles() ||
    !syntheticDatabase(db) ||
    !db ||
    db !== process.env.TEST_DATABASE_URL ||
    !url ||
    !syntheticDatabase(url)
  )
    throw Error("Service connection unavailable");
  const base = new URL(db),
    u = new URL(url);
  if (
    base.host !== u.host ||
    base.pathname !== u.pathname ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(u.pathname) ||
    !u.password ||
    u.username !== "qp_" + service ||
    base.username !== "qp_login"
  )
    throw Error("Incorrect service boundary");
  u.searchParams.set("connection_limit", String(budgets[service]));
  u.searchParams.set("pool_timeout", "4");
  u.searchParams.set("connect_timeout", "4");
  return u.href;
}
// Resolve at first use so standalone workers need no other service credentials.
// Existing managed deployments retain their own client. Restricted mode has
// no fallback on missing configuration, invalid identity or connection failure.
export function database(service: Service) {
  if (!isolatedRoles()) return systemDb;
  const uri = serviceUrl(service);
  const current = clients.get(service);
  if (current) {
    if (current.uri !== uri)
      throw Error("Rotate service pools before reconnecting");
    return current.client;
  }
  const client = new PrismaClient({ datasourceUrl: uri });
  clients.set(service, { uri, client });
  return client;
}
export function scoped(service: Service) {
  return new Proxy({} as PrismaClient, {
    get(_, key) {
      const client = database(service);
      const value = Reflect.get(client, key);
      return typeof value === "function" ? value.bind(client) : value;
    },
  });
}
export async function drainServices() {
  const active = [...clients.values()];
  clients.clear();
  await Promise.all(active.map((c) => c.client.$disconnect()));
}
