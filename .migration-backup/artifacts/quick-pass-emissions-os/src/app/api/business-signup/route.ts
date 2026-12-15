import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { systemDb } from "@/lib/system-db";
import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";

export const runtime = "nodejs";

const signupInput = z
  .object({
    businessName: z.string().trim().min(2).max(120),
    ownerName: z.string().trim().min(2).max(160),
    email: z
      .email()
      .max(254)
      .transform((email) => email.toLowerCase()),
    password: z.string().min(12).max(128),
    confirmPassword: z.string().min(12).max(128),
  })
  .refine((input) => input.password === input.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords must match.",
  });

class SignupEmailAlreadyUsed extends Error {}

function redirectTo(path: string) {
  return new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "no-store" },
  });
}

function allowedOrigins(request: Request) {
  const origins = new Set([new URL(request.url).origin]);
  if (process.env.BETTER_AUTH_URL) {
    try {
      origins.add(new URL(process.env.BETTER_AUTH_URL).origin);
    } catch {
      // An invalid configured origin is not trusted.
    }
  }
  if (process.env.NODE_ENV === "development" && process.env.REPLIT_DEV_DOMAIN)
    origins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
  return origins;
}

function signupRateKeys(request: Request, email: string) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const address = forwarded || request.headers.get("x-real-ip") || "unknown";
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  return [
    { key: `business-signup:ip:${digest(address)}`, max: 5 },
    { key: `business-signup:email:${digest(email)}`, max: 3 },
  ];
}

async function consumeSignupLimits(request: Request, email: string) {
  const now = BigInt(Date.now());
  const windowMs = 60n * 60n * 1000n;
  return systemDb.$transaction(async (tx) => {
    let allowed = true;
    for (const { key, max } of signupRateKeys(request, email)) {
      const rows = await tx.$queryRaw<{ count: number }[]>`
        INSERT INTO "RateLimit" ("id", "key", "count", "lastRequest")
        VALUES (${randomUUID()}, ${key}, 1, ${now})
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE
            WHEN "RateLimit"."lastRequest" < ${now - windowMs} THEN 1
            ELSE LEAST("RateLimit"."count" + 1, ${max + 1})
          END,
          "lastRequest" = CASE
            WHEN "RateLimit"."lastRequest" < ${now - windowMs} THEN ${now}
            ELSE "RateLimit"."lastRequest"
          END
        RETURNING "count"`;
      if ((rows[0]?.count ?? max + 1) > max) allowed = false;
    }
    await tx.rateLimit.deleteMany({
      where: {
        key: { startsWith: "business-signup:" },
        lastRequest: { lt: now - 30n * 24n * 60n * 60n * 1000n },
      },
    });
    return allowed;
  });
}

async function createBusinessAccount(input: z.infer<typeof signupInput>) {
  const password = await hashPassword(input.password);
  const base =
    input.businessName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "business";

  return systemDb.$transaction(async (tx) => {
    // Serialize account creation with the existing owner/manager invitation actions.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183502)`;
    const existing = await tx.user.findFirst({
      where: { email: { equals: input.email, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) throw new SignupEmailAlreadyUsed();

    const business = await tx.business.create({
      data: {
        name: input.businessName,
        slug: `${base}-${randomBytes(3).toString("hex")}`,
        environmentIntegrations: false,
        setupRequired: true,
      },
    });
    const owner = await tx.user.create({
      data: {
        businessId: business.id,
        name: input.ownerName,
        email: input.email,
        role: "OWNER",
        emailVerified: false,
        allStations: true,
        businessWideAccess: true,
        employee: { create: { businessId: business.id, jobRole: "Owner" } },
      },
    });
    await tx.account.create({
      data: {
        id: randomUUID(),
        userId: owner.id,
        accountId: owner.id,
        providerId: "credential",
        password,
      },
    });
    await tx.auditLog.create({
      data: {
        businessId: business.id,
        actorId: owner.id,
        action: "BUSINESS_SELF_REGISTERED",
        entityId: business.id,
        details: { source: "preview_signup" },
      },
    });
    return business.id;
  });
}

export async function POST(request: Request) {
  if (!previewProvisioningEnabled()) return redirectTo("/login?error=signup_disabled");

  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(request).has(origin)) return redirectTo("/signup?error=security");
  if (Number(request.headers.get("content-length") || 0) > 16_384)
    return redirectTo("/signup?error=invalid");

  try {
    const contentType = request.headers.get("content-type")?.split(";")[0]?.trim();
    if (contentType !== "application/x-www-form-urlencoded")
      return redirectTo("/signup?error=invalid");
    const body = await request.text();
    if (body.length > 16_384) return redirectTo("/signup?error=invalid");
    const form = new URLSearchParams(body);
    const input = signupInput.safeParse({
      businessName: form.get("businessName"),
      ownerName: form.get("ownerName"),
      email: form.get("email"),
      password: form.get("password"),
      confirmPassword: form.get("confirmPassword"),
    });
    if (!input.success) return redirectTo("/signup?error=invalid");
    if (!(await consumeSignupLimits(request, input.data.email)))
      return redirectTo("/signup?error=rate_limit");

    const existing = await systemDb.user.findFirst({
      where: { email: { equals: input.data.email, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) return redirectTo("/signup?error=exists");

    await createBusinessAccount(input.data);
    const headers = new Headers(request.headers);
    headers.set("content-type", "application/json");
    headers.delete("content-length");
    const signIn = await auth.handler(
      new Request(new URL("/api/auth/sign-in/email", request.url), {
        method: "POST",
        headers,
        body: JSON.stringify({ email: input.data.email, password: input.data.password }),
      }),
    );
    if (!signIn.ok) return redirectTo("/login?error=account_created");

    const response = redirectTo("/setup/business");
    for (const cookie of signIn.headers.getSetCookie())
      response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    if (error instanceof SignupEmailAlreadyUsed) return redirectTo("/signup?error=exists");
    // Never log signup form values, passwords, hashes, or authentication errors.
    return redirectTo("/signup?error=unavailable");
  }
}
