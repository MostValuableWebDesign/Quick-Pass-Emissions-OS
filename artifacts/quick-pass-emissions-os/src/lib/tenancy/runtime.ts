import { isolatedRoles } from "../service-db";
import { currentOperation } from "./operation";
import { Prisma, PrismaClient } from "@prisma/client";
import { runInScope, type TenantScope } from "./context";
import { currentScope, ownsConnections } from "./scope";
import { tenancyExtension } from "./extension";

type Tx = Prisma.TransactionClient;
type Options = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};
type Work = (tx: Tx) => Promise<unknown>;

export function localSettings(scope: TenantScope) {
  // SET LOCAL works before a caller's SET TRANSACTION READ ONLY. Only fixed
  // names and UTF-8 hex literals enter SQL. Never set session-wide state.
  return Object.entries({
    business: scope.businessId,
    station: scope.activeStationHash ?? "",
    station_id: scope.activeStationId ?? "",
    actor: scope.userId ?? "",
    restricted: scope.restrictedStations ? "1" : "0",
    wide: scope.businessWideAccess ? "1" : "0",
    certificates: scope.certificateAccess ? "1" : "0",
    managed: ownsConnections(scope) ? "1" : "0",
    owner: scope.owner ? "1" : "0",
    token: scope.source === "token" ? "1" : "0",
  }).map(
    ([key, value]) => "SET LOCAL qp." + key + " = '" + Buffer.from(value).toString("hex") + "'",
  );
}

export function tenantClient(base: PrismaClient, enforceRole: boolean) {
  const scoped = base.$extends(tenancyExtension) as unknown as PrismaClient;
  async function transaction(work: Work, options?: Options) {
    if (typeof work !== "function") throw Error("Use an interactive tenant transaction.");
    const scope = await currentScope();
    return runInScope(scope, () =>
      scoped.$transaction(async (tx) => {
        if (enforceRole) {
          await tx.$executeRawUnsafe("SET LOCAL ROLE qp_tenant");
          for (const statement of localSettings(scope)) await tx.$executeRawUnsafe(statement);
        }
        return work(tx);
      }, options),
    );
  }
  const models = new Set(
    Prisma.dmmf.datamodel.models.map((m) => m.name[0].toLowerCase() + m.name.slice(1)),
  );
  const delegates = new Map<string, object>();
  // Prisma operations started outside a service transaction need the same
  // connection for SET LOCAL and the query, including parameterized raw SQL.
  return new Proxy(scoped, {
    get(target, key) {
      const bound = currentOperation();
      if (bound) {
        if (key === "$transaction") return (work: Work) => work(bound.tx);
        if (
          typeof key === "string" &&
          (models.has(key) || key.startsWith("$queryRaw") || key.startsWith("$executeRaw"))
        )
          return Reflect.get(bound.tx, key);
      }
      if (key === "$transaction") return transaction;
      if (!enforceRole || typeof key !== "string" || key === "$disconnect" || key === "$connect")
        return Reflect.get(target, key);
      if (["$queryRaw", "$executeRaw", "$queryRawUnsafe", "$executeRawUnsafe"].includes(key))
        return (...args: unknown[]) =>
          transaction((tx) => Reflect.apply(Reflect.get(tx, key), tx, args));
      if (!models.has(key)) return undefined;
      if (!delegates.has(key))
        delegates.set(
          key,
          new Proxy(
            {},
            {
              get(_, method) {
                if (typeof method !== "string" || method === "then") return undefined;
                return (...args: unknown[]) =>
                  transaction((tx) => {
                    const delegate = Reflect.get(tx, key);
                    return Reflect.apply(Reflect.get(delegate, method), delegate, args);
                  });
              },
            },
          ),
        );
      return delegates.get(key);
    },
  });
}

export function runtimeClient(system: PrismaClient) {
  const url = process.env.TENANT_DATABASE_URL;
  const rehearsal = isolatedRoles();
  if (!url && rehearsal) throw Error("Tenant login required");
  if (!url) return tenantClient(system, false);
  const privileged = new URL(process.env.DATABASE_URL!);
  const restricted = new URL(url);
  if (
    privileged.host !== restricted.host ||
    privileged.pathname !== restricted.pathname ||
    privileged.username === restricted.username ||
    restricted.username !== "qp_app" ||
    [...restricted.searchParams.keys()].some(
      (k) => !["connection_limit", "sslmode", "pool_timeout"].includes(k),
    )
  )
    throw Error("Tenant connection must use the restricted login on the same database.");
  if (rehearsal) {
    if (privileged.username !== "qp_login" || !restricted.password || restricted.hostname !== "127.0.0.1" ||
        !/^\/drill_[a-f0-9]{32}_test$/.test(restricted.pathname) || process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL)
      throw Error("Tenant drill mismatch");
    restricted.searchParams.set("connection_limit", "4");
    restricted.searchParams.set("pool_timeout", "4");
  }
  return tenantClient(new PrismaClient({ datasourceUrl: rehearsal ? restricted.href : url }), true);
}
