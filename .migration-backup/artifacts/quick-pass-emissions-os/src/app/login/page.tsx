import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoginBrand } from "@/components/login-brand";
import { RememberLoginEmail } from "@/components/remember-login-email";
import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";
import "./login.css";
import "./login-brand.css";
// Native form POSTs need their real same-origin identity. Keep external referrers
// private and leave the global no-referrer policy on authenticated pages.
export const metadata: Metadata = { title: "Sign in", referrer: "same-origin" };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error: errorCode } = await searchParams;
  const error =
    errorCode === "rate_limit"
      ? "Too many sign-in attempts. Wait a minute before trying again."
      : errorCode === "security"
        ? "Sign-in was blocked by browser security validation. Reload the preview and try again."
        : errorCode === "unavailable"
          ? "Cannot connect. Please try again."
          : errorCode === "workspace"
            ? "This account is not linked to an active business workspace. Contact your owner."
            : errorCode === "account_created"
              ? "Your account was created. Sign in to continue business setup."
              : errorCode
                ? "Unable to sign in. Check your credentials or try again later."
                : "";
  const signupAvailable = previewProvisioningEnabled();
  return (
    <div className="login-page login-professional">
      <LoginBrand />
      <section className="login-panel" aria-labelledby="sign-in-heading">
        <form className="login-form" method="post" action="/api/sign-in">
          <p className="login-access-label">
            <LockKeyhole size={14} aria-hidden="true" /> MANAGEMENT WORKSPACE
          </p>
          <h2 id="sign-in-heading">Sign in.</h2>
          <p className="muted">Welcome back to your business workspace.</p>
          <RememberLoginEmail>
            <label className="field">
              <span>Password</span>
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                minLength={12}
                maxLength={128}
                required
              />
            </label>
          </RememberLoginEmail>
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          {errorCode === "workspace" && process.env.NODE_ENV === "production" && (
            <p className="login-help">
              <Link className="text-link" href="/workspace-recovery">
                Restore Quick Pass owner access
              </Link>
            </p>
          )}
          <Button type="submit">
            Sign in
            <ArrowRight size={17} aria-hidden="true" />
          </Button>
          <p className="login-help">
            {signupAvailable ? (
              <>
                New here?{" "}
                <Link className="text-link" href="/signup">
                  Create an account and business
                </Link>
              </>
            ) : (
              <>
                For owners and management only.
                <br />
                Need access? Contact your account owner.
              </>
            )}
          </p>
        </form>
      </section>
    </div>
  );
}
