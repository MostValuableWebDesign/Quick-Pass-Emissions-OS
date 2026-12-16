# Georgia Emissions Analyzer Setup — Evidence Notes

**Status:** Implemented and verified in the development preview.
**Updated:** December 9, 2026

## Findings

- GCAF’s Certified Equipment Manufacturers list (updated August 2025) names Opus Inspection (ESP) and Worldwide Environmental Products (WEP) as equipment manufacturers and provides service numbers. It does not name specific models. [GCAF list](https://static1.squarespace.com/static/6269ac61c64ade553d4aceed/t/689b547883f17b2324c51722/1755010168920/GCAF%2BCertified%2BEquipment%2BManufacturers%2BAugust%2B2025.pdf)
- GCAF’s station-owner presentation says station applications include analyzer manufacturer, model, and serial number; equipment manufacturers handle analyzer operation and maintenance questions. [Station-owner presentation, page 43](https://static1.squarespace.com/static/6269ac61c64ade553d4aceed/t/6944d309907d3a13589021d0/1766118153161/GCAF%2BStation%2BOwner%2BPresentation%2B2026%2B%281%29.pdf#page=43)
- WEP identifies the EIS 6000 as its Georgia analyzer for Phase V and VI and describes it as GCAF-certified. [WEP Georgia program](https://www.wep-inc.com/inspection-maintenance-programs/georgia/)
- Opus/ESP’s Georgia page confirms Georgia-specific analyzer support and lists service contacts. The supplied research identifies System1 Gen3 for Phase V; Phase VI configuration is not independently established here, so the app tells users to confirm it with Opus or GCAF. [ESP Georgia page](https://esp-global.com/en_US/IM/Georgia)
- GCAF’s list gives Opus sales and service at 800-695-4377 and WEP service at 877-832-7664. ESP separately lists espinfo@esph.com; WEP publishes servicesupport@wep-inc.com and its service page. [ESP service request](https://esp-global.com/en_US/Contact/Request-Service-Call) · [WEP service support](https://www.wep-inc.com/service-support/)
- GCAF program and station support is separate from analyzer hardware service: 800-449-2471 and industry@cleanairforce.com. [GCAF contact page](https://cleanairforce.com/contact-us)

## Setup and display decisions

- Georgia setup offers Opus Inspection (ESP) and WEP, plus “Other / not listed” and “I’m not sure.”
- Owners can record one or more analyzers per station, enter a model from the equipment label, and add a serial number when available.
- Service & Support shows only manufacturer contacts matching analyzer records in that business workspace. It distinguishes equipment support from GCAF program questions and does not send messages.
- The GCAF connection’s “Analyzer ID” remains separate from the physical analyzer’s manufacturer, model, and serial.

## Limits

- The GCAF manufacturer list is dated August 2025. Confirm model/phase compatibility with GCAF or the manufacturer if it affects station certification.
- The supplied System1 Gen3 Phase V note is treated as provisional for setup guidance; the UI does not claim Phase VI compatibility.

## Verification

- The production build compiled the setup, equipment registry, and Service & Support routes.
- Analyzer selection and manufacturer/model validation tests passed; isolated workspace tests confirmed station ownership and manufacturer-specific contacts.
- The isolated Georgia onboarding suite used a test provider and confirmed setup remains incomplete before verification/imports, and only becomes ready after both initial imports succeed.
- The development preview migration is additive. Production was not migrated, changed, or published.
