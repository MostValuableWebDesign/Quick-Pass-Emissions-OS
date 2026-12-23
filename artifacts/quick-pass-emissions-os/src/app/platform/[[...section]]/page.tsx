import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { origin, cookie } from "@/modules/platform/boundary";
import { read } from "@/modules/platform/broker";
import { denied } from "@/modules/platform/accounts";
import { pages } from "@/modules/platform/policy";
import { KeyControl } from "../key-control";
import { Panel } from "../panel";
import "../platform.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform administration" };
const messages = {
  saved: "Change recorded.",
  pending: "Awaiting a second Director’s approval.",
  mail: "If eligible, your operator mailbox will receive a private recovery token.",
  expired: "Sign in again to continue.",
  failed:
    "Request unavailable. Check your details, permissions and verification code.",
};
function Entry({ notice }: { notice?: string }) {
  return (
    <section className="entry card">
      <div className="cap">Quick Pass OS · Isolated</div>
      <h1>Operator sign-in</h1>
      {notice && <p role="status">{notice}</p>}
      <form action="/platform/action/login" method="post">
        <label>
          Operator email
          <input type="email" autoComplete="username" name="email" required />
        </label>
        <label>
          Password
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
          />
        </label>
        <label>
          Authenticator or recovery code
          <input type="password" name="code" autoComplete="off" required />
        </label>
        <button>Sign in</button>
        <KeyControl />
      </form>
      <details>
        <summary>Accept invitation or reset access</summary>
        <form action="/platform/action/begin" method="post">
          <label>
            Private mailbox token
            <input type="password" name="token" required />
          </label>
          <label>
            New password · 14 characters minimum
            <input
              type="password"
              name="password"
              autoComplete="new-password"
              minLength={14}
              required
            />
          </label>
          <label>
            One-time recovery code for resets
            <input type="password" autoComplete="off" name="backup" />
          </label>
          <button>Set up authenticator</button>
        </form>
      </details>
      <details>
        <summary>Request recovery</summary>
        <form action="/platform/action/recover" method="post">
          <label>
            Operator email
            <input name="email" type="email" required />
          </label>
          <button>Request recovery token</button>
        </form>
      </details>
    </section>
  );
}
export default async function Platform({
  params,
  searchParams,
}: {
  params: Promise<{ section?: string[] }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const site = origin();
  if (!site || (await headers()).get("host") !== new URL(site).host) notFound();
  const { section = [] } = await params;
  if (
    section.length > 1 ||
    (section.length === 1 && !/^[0-8]$/.test(section[0]))
  )
    notFound();
  const status = (await searchParams).notice;
  const notice =
    status && Object.hasOwn(messages, status)
      ? messages[status as keyof typeof messages]
      : undefined;
  const key = (await cookies()).get(cookie)?.value;
  if (!key) return <Entry notice={notice} />;
  const view = await read(
    key,
    section.length ? pages[Number(section[0])] : undefined,
  ).catch(async () => {
    await denied("READ", key).catch(() => undefined);
    return null;
  });
  if (!view)
    return (
      <Entry notice="This section is unavailable. Check your role or sign in again." />
    );
  return <Panel v={view} notice={notice} />;
}
