import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoginBrand } from "@/components/login-brand";
import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";
import "../login/login.css";
import "../login/login-brand.css";

export const metadata: Metadata = {
  title: "Create your business | Quick Pass",
  referrer: "same-origin",
};

const errors: Record<string, string> = {
  account_created: "Your account was created. Sign in below to continue setup.",
  exists: "An account already uses that email. Sign in or use another email address.",
  invalid: "Check your entries. Passwords must match and be at least 12 characters.",
  rate_limit: "Too many signup attempts. Wait an hour before trying again.",
  security: "This request was blocked by browser security. Reload the page and try again.",
  unavailable: "The business could not be created. Check your entries and try again.",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (!previewProvisioningEnabled()) notFound();
  const { error: errorCode } = await searchParams;

  return (
    <div className="login-page login-professional">
      <LoginBrand />
      <section className="login-panel" aria-labelledby="signup-heading">
        <form className="login-form" method="post" action="/api/business-signup">
          <p className="login-access-label">
            <LockKeyhole size={14} aria-hidden="true" /> PREVIEW BUSINESS SETUP
          </p>
          <h2 id="signup-heading">Get started.</h2>
          <p className="muted">
            Create your account and business. No existing login or invitation is needed.
          </p>
          <label className="field">
            <span>Business name</span>
            <input
              name="businessName"
              autoComplete="organization"
              minLength={2}
              maxLength={120}
              required
            />
          </label>
          <label className="field">
            <span>Your name</span>
            <input name="ownerName" autoComplete="name" minLength={2} maxLength={160} required />
          </label>
          <label className="field">
            <span>Email address</span>
            <input name="email" type="email" autoComplete="email" maxLength={254} required />
          </label>
          <label className="field">
            <span>Create password</span>
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
          <label className="field">
            <span>Confirm password</span>
            <input
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
          {errorCode && (
            <p role="alert" className="error-text">
              {errors[errorCode] ?? errors.unavailable}
            </p>
          )}
          <Button type="submit">
            Create account and business
            <ArrowRight size={17} aria-hidden="true" />
          </Button>
          <p className="login-help">
            Preview only. No verification email is sent. Your email is used to sign in.
          </p>
          <p className="login-help">
            Already have an account?{" "}
            <Link className="text-link" href="/login">
              Sign in
            </Link>
          </p>
        </form>
      </section>
    </div>
  );
}
