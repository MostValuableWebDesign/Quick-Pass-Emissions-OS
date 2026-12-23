import { z } from "zod";
import { requireAccess as check } from "@/modules/identity/boundary";
import type { Tx, Login } from "@/modules/identity/account";
import { catalog } from "@/modules/subscription/policy";
import { billingEnabled } from "@/modules/subscription/boundary";
import { db, owner, target } from "@/modules/subscription/broker";
import type { Release } from "./policy";

// Called with the enrollment transaction. An empty registry preserves Phase 7.
export async function offer(tx: Tx, mode: string) {
  if (mode !== "TRIAL") return;
  const [r] = await tx.$queryRaw<
    Release[]
  >`SELECT version,terms,days,promo,effective FROM platform.release
 WHERE effective<=statement_timestamp() ORDER BY effective DESC LIMIT 1`;
  check(!r || billingEnabled());
  if (r) return { ...r, terms: catalog.parse(r.terms) };
}
export async function ownerCases(tx: Tx, b: string) {
  const [ready] = await tx.$queryRaw<
    { enabled: boolean; held: boolean }[]
  >`SELECT EXISTS(SELECT FROM platform.release) AS enabled,
 EXISTS(SELECT FROM platform.control WHERE business=${b} AND suspended) AS held`;
  if (!ready.enabled) return null;
  await tx.$queryRaw`SELECT 1 FROM platform.expire_cases()`;
  const tickets = await tx.$queryRaw<
    {
      id: string;
      agent: string;
      site: string | null;
      purpose: string;
      state: string;
      expires: Date;
    }[]
  >`SELECT t.id,o.email AS agent,t.site,t.purpose,t.state,t.expires FROM platform.ticket t JOIN platform.operator o ON o.id=t.agent
 WHERE t.business=${b} ORDER BY (t.state IN ('APPROVED','REQUESTED')) DESC,t.created DESC LIMIT 25`;
  const [trial] = await tx.$queryRaw<
    { eligible: boolean }[]
  >`SELECT (a.projection->>'status'='trial' AND public.qp_workspace_open(a.business)
 AND NOT EXISTS(SELECT FROM platform.extension WHERE business=a.business)
 AND NOT EXISTS(SELECT FROM platform.trial_request WHERE business=a.business AND expires>clock_timestamp()))
 AS eligible FROM public."SubscriptionAccount" a WHERE a.business=${b}`;
  return {
    reference: b,
    held: ready.held,
    eligible: trial?.eligible,
    tickets: tickets.map((t) => ({ ...t, expires: t.expires.toISOString() })),
  };
}
export function consent(key: Login, raw: unknown) {
  const v = target
    .extend({
      id: z.uuid(),
      site: z.string().min(1).optional(),
      action: z.enum(["APPROVED", "REFUSED", "REVOKED"]),
      code: z.string().min(6).max(64),
    })
    .parse(raw);
  return db(async (tx) => {
    const { a, member } = await owner(tx, key, v, v.code);
    if (v.action === "APPROVED") {
      check(v.site);
      const [site] = await tx.$queryRaw<
        unknown[]
      >`SELECT 1 FROM public."Station" s JOIN public."EnrollmentClaim" c
       ON c.fingerprint=s."stationHash" AND c.draft=${a.draft}::uuid AND c.state='BOUND'
       WHERE s."businessId"=${a.business} AND s.id=${v.site} AND s.active AND s."registeredNumber"
       AND public.qp_subscription_seat(s."businessId",s.id,true) FOR SHARE`;
      check(site);
    } else check(!v.site);
    const initial = v.action === "REVOKED" ? "APPROVED" : "REQUESTED";
    const [r] = await tx.$queryRaw<
      { purpose: string }[]
    >`UPDATE platform.ticket t SET state=${v.action},
  expires=CASE WHEN ${v.action}='APPROVED' THEN clock_timestamp()+interval '15 minutes' ELSE expires END,
  site=coalesce(${v.site ?? null},t.site),member=${member.id},revision=${member.revision}
  WHERE id=${v.id}::uuid AND business=${a.business} AND expires>clock_timestamp() AND state=${initial}
   AND (${v.action}<>'APPROVED' OR (public.qp_workspace_open(business) AND EXISTS(SELECT FROM platform.operator o WHERE o.id=t.agent AND o.active AND o.duty IN ('Director','Support')))) RETURNING purpose`;
    check(r);
    await tx.$executeRaw`INSERT INTO platform.event(actor,action,target,reason) VALUES(${key.subject},${v.action},${v.id},${r.purpose})`;
  });
}
export function requestExtension(key: Login, raw: unknown) {
  const v = target
    .extend({
      code: z.string().min(6).max(64),
      days: z.int().min(1).max(90),
      reason: z.enum(["SETUP", "VERIFICATION"]),
    })
    .parse(raw);
  return db(async (tx) => {
    const { a, member } = await owner(tx, key, v, v.code);
    check(a.projection.status === "trial" && a.stamp < a.deadline);
    check(
      (await tx.$executeRaw`INSERT INTO platform.trial_request(business,member,revision,reason,days,expected,expires)
   SELECT ${a.business},${member.id},${member.revision},${v.reason},${v.days},${a.deadline},clock_timestamp()+interval '24 hours'
   WHERE EXISTS(SELECT FROM platform.release) AND public.qp_workspace_open(${a.business})
    AND NOT EXISTS(SELECT FROM platform.extension WHERE business=${a.business})
   ON CONFLICT(business) DO UPDATE SET member=excluded.member,revision=excluded.revision,reason=excluded.reason,days=excluded.days,
    expected=excluded.expected,expires=excluded.expires WHERE trial_request.expires<=clock_timestamp()`) ===
        1,
    );
    await tx.$executeRaw`INSERT INTO platform.event(actor,action,target,reason) VALUES(${key.subject},'REQUEST_EXTENSION',${a.business},${v.reason + ":" + v.days})`;
  });
}
