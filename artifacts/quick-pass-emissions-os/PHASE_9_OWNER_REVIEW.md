# Phase 9 owner review

**No record changes requested in this draft.** Record each decision separately with reviewer, decision date, effective date, scope, evidence reference and approver. Keep customer evidence in controlled storage. This review uses the code and prior sanitized findings. It makes no assertion about which production rows were affected.

## Equipment that may have been archived during editing

[Phase 9 hardening](SAAS_PHASE_9.md) found that an omitted equipment status could be interpreted as an archive request. The earlier fix preserves an existing status when omitted. It cannot establish intent for older edits.

1. Have an authorized operator prepare a read-only list of inactive equipment with station, last edit, attributable audit events, last maintenance and later service evidence. Include the old and new status when captured. Preserve a separate category for unavailable audit evidence.
2. Compare with the physical emissions equipment roster and retirement records. A later service record is a review signal. It does not prove the unit is active.
3. Mark each candidate **confirmed retired**, **confirmed in service** or **undetermined**. Authorize any individual reactivation separately, retaining the equipment ID, maintenance links, original audit trail and archived evidence. Keep undetermined items unchanged. Retired non-emissions modules stay out of scope.

## Which visits belong in historical reports

The [regression register](SAAS_PHASE_9.md) separates physical inspection volume, completed visits, payment evidence and returns. These can have different totals. Existing tests use station scope, Eastern business dates, valid VIN evidence and the 30 versus 31 day retest boundary. Missing payment evidence alone does not establish an incomplete inspection. Missing or conflicting plates do not justify an inferred VIN join.

Review one redacted source pair on each side of the boundary, one spanning Eastern midnight, one failed test followed by a retest, one with missing payment evidence, and one ambiguous vehicle match. For each, supply the report name, period, authorized station, anonymized vehicle key, original timestamp and timezone, outcome, retest flag, completion and payment evidence, expected numerator and denominator and reason. Decide whether the metric counts events, billable visits or unique returning vehicles. Specify the prior-history search interval and whether the return must be at the same location.

Keep the 37 previously unresolved inspections and 41 partially reconciled windows visible for reconciliation. Preserve all VIN history, hashes, source evidence and first observations. The historical license plate gap remains a coverage limitation. No historical figures or financial outputs should change without reviewed examples, an approved versioned definition and a before/after report.

## Prospective invoice terms

[Phase 5](SAAS_PHASE_5_IMPLEMENTATION.md) documents a Net 30 historical default and 15 calendar days in the legacy issuance path. A default alone cannot establish negotiated dealer terms.

| Owner choice | Effect on newly issued documents after approval                                    |
| ------------ | ---------------------------------------------------------------------------------- |
| Net 15       | Retain the legacy issuance interval as the explicit default.                       |
| Net 30       | Add 15 calendar days to the default interval. Review cash collection timing first. |
| Defer        | Leave both existing paths unchanged pending agreement review.                      |

Select the default, effective issue date, dealer exceptions, whether an unissued draft requires a new preview, and how weekends or holidays are handled. Confirm a sample due date for each exception. Apply an authorized dealership override ahead of the default. Preserve every issued due date and invoice snapshot, approval, payment allocation, receipt and collection history. Keep payroll, commission and reporting calculations unchanged. **The current decision is pending.**
