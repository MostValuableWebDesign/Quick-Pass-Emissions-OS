# Dealerships & Billing workspace

## Using the workspace

- The shallow navigation group contains **Dealerships**, **Invoices**, and **Payments**.
- Account Overview shows current recorded balances, unbilled work, latest invoice,
  contacts, and billing authorization. Editing stays in its dedicated section.
- **New invoice** opens a searchable dealership picker. **Create invoice** on an
  account or directory row opens the same builder with the dealership selected.
- The builder is **Select services → Review invoice → Save draft**. Service search,
  date filters, and pages do not discard selections. The existing 100-service
  allocation limit is explicit; the selectable service collection is not truncated.
- Invoice review uses the same integer-cent calculation as the server. The server
  independently checks permissions, authorization, dates, and service eligibility
  under the existing allocation lock.
- Failed saves retain local input and explain changed services. Refresh eligibility
  to see which selections became unavailable. Successful saves open the saved draft.
- Invoice and payment lists use server-side pagination. Archived dealerships remain
  available in the billing filter so their historical invoices can still be found.
- Filtered list origins travel with record links, including links into Payments.

## Safety boundaries

The existing finance services, numbering, snapshot creation, VIR review/upload,
email actions, Stripe actions, receipt reversals, and lifecycle operations remain
authoritative. This redesign does not migrate business data, change existing invoice
dates, introduce automatic sending, or publish the application.

Viewing, reviewing, and saving an ordinary draft do not email the customer or
create a payment page. The existing explicit test-send behavior still allows real
payment and retains its warning. Sending, external delivery, payment recording,
voiding, and archiving continue to use their existing actions and state guards.

## Repeatable verification

Run from the repository root:

```sh
pnpm --filter @workspace/quick-pass-emissions-os run typecheck
pnpm --filter @workspace/quick-pass-emissions-os run lint
pnpm --filter @workspace/quick-pass-emissions-os run format:check
pnpm --filter @workspace/quick-pass-emissions-os run test
pnpm --filter @workspace/quick-pass-emissions-os run test:isolated --tests=billing-workspace-database.test.ts
E2E_BILLING_ONLY=1 E2E_DIRECT=1 pnpm --filter @workspace/quick-pass-emissions-os run test:e2e
E2E_NEXT_DIST_DIR=.next-e2e-build-verification pnpm --filter @workspace/quick-pass-emissions-os run build
```

The isolated runners create and remove only their own temporary databases.
The browser runner signs in native synthetic owner/manager accounts on a separate
local port; it does not replace the managed preview database or require customer
credentials. No customer email or live Stripe action is part of these checks.

Coverage includes both creation entry points, cross-page selections, review/back
navigation, real draft persistence and navigation, filtered-list return, more than
100 historical invoices, archived records, zero eligible work, missing terms, stale
allocation, preserved input, derived balance filters, owner/manager boundaries,
anonymous rejection, phone layout, and keyboard use.

Synthetic screenshots are written to the ignored
`generated-artifacts/billing/` directory at the repository root. They are not
customer documents and are not included in source control or publishing.

## Verification limitations found during this work

- The focused billing/navigation/lifecycle suite passed 110 checks.
- Six isolated database checks passed, including paid, partial, overdue, and voided
  status filtering before pagination.
- The production build passed. This was a local build, not a deployment.
- Repo-wide lint completed without errors and reported five warnings in unchanged
  components.
- The full unit run reported three failures in unchanged station-portal tests
  involving incomplete vehicle identities. A billing markup assertion from that
  run was corrected and confirmed in the focused suite.
- Repo-wide formatting reported existing issues outside this redesign. Formatting
  is checked separately for changed files; unrelated files were not reformatted.
- The signed-in development baseline was inspected before redesigning. The later
  external browser session expired, so final mutable-flow checks use the isolated
  native browser instead. Production's signed-in screens were not re-tested.
- A native browser attempt completed both draft-entry paths, saving and reloading
  drafts, filtered-list return, empty/missing-terms handling, stale selections,
  old invoices, and archived-invoice navigation. The complete two-journey suite
  is **not green**: mobile keyboard navigation did not leave the directory, and
  another run stalled entering the dealership picker. These are unresolved
  verification failures, not passing checks. Final signed-in investigation is
  needed before claiming full desktop/phone acceptance.
