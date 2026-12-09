# Research Notes: Georgia Emissions Analyzer Support

**Status:** complete
**Depth:** Quick

## Plan

- **Question:** Which analyzer makes/models are approved or supported for Georgia emissions testing, and which verified service contacts can be selected in setup?
- **Scope:** Georgia emissions analyzers, official approval sources, manufacturer/service support contacts; exclude unsupported assumptions and unrelated vehicle diagnostic tools.
- **Audience:** Quick Pass workspace owners and managers.
- **Deliverable:** A concise sourced summary to guide an analyzer selector and relevant contacts in the app.

## Focus Areas

| # | Area | Status | Sources |
|---|---|---|---|
| 1 | Georgia-approved analyzer makes and models | limited | 3 official GCAF pages checked; none named a make/model |
| 2 | Manufacturer and Georgia service contacts | blocked | Search/fetch service returned 402; no match verified |
| 3 | Contact matching and setup implications | limited | Existing app notes identify OPUS as unverified |

## Coverage Checklist

- [ ] Current approved makes/models remain unverified; official pages checked did not identify them.
- [x] Existing OPUS contact is unverified and must not be treated as approval evidence.
- [ ] Manufacturer-authorized Georgia support contacts could not be verified.
- [ ] Provider coverage by analyzer family could not be verified.
- [x] Do not prefill a selector or imply a provider/model match without an authoritative source.

## Findings Log

_[@key] markers reference sources in research/sources.json; they become numbered citations in the final report._

### Georgia-approved analyzer makes and models

- Reviewed GCAF station opening, recertification, and station/analyzer close-out pages on 2026-12-08. The retrieved page text did not identify analyzer makes or models; this does not establish that GCAF has no separate list.
- The app's GCAF connection field is an analyzer identifier, not a verified manufacturer/model choice.

### Manufacturer and Georgia service contacts

- The project records an OPUS analyzer-support contact as owner-supplied and not independently verified. It is not evidence of current statewide approval or model-specific service coverage.
- Web search and web-fetch callbacks returned `402 Payment Required`; no provider/model relationship was established.

### Contact matching and setup implications

- Hold the setup selector until a current analyzer list and provider coverage are confirmed. Never label a model approved or claim provider coverage based only on the existing app entry.
- Source pages checked: [GCAF: Open a Station](https://cleanairforce.com/stations/owners-managers/open-a-station), [GCAF: Recertify Your Station](https://cleanairforce.com/stations/owners-managers/recertify-your-station), [GCAF: Station/Analyzer Close-Out Form](https://cleanairforce.com/stations/station-analyzer-closeout-form).

## Conflicts & Open Questions

The accessible public pages did not provide an equipment list. A current GCAF publication or written confirmation from GCAF and the applicable support provider is still needed.

## Gaps

Moved to limitations: current approved models, provider authorization, geographic coverage, and support contact details could not be established with the available research service.
