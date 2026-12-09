export const GCAF_MANUFACTURER_LIST = {
  label: "GCAF Certified Equipment Manufacturers",
  updated: "August 2025",
  url: "https://static1.squarespace.com/static/6269ac61c64ade553d4aceed/t/689b547883f17b2324c51722/1755010168920/GCAF%2BCertified%2BEquipment%2BManufacturers%2BAugust%2B2025.pdf",
} as const;

export const GCAF_STATION_OWNER_GUIDE = {
  label: "GCAF Station Owner Presentation · equipment requirements",
  url: "https://static1.squarespace.com/static/6269ac61c64ade553d4aceed/t/6944d309907d3a13589021d0/1766118153161/GCAF%2BStation%2BOwner%2BPresentation%2B2026%2B%281%29.pdf#page=43",
} as const;

export const ANALYZER_MANUFACTURERS = [
  {
    key: "OPUS_ESP",
    label: "Opus Inspection (ESP)",
    models: [
      {
        key: "SYSTEM1_GEN3",
        label: "System1 Gen3",
        note: "Georgia Phase V documentation; confirm Phase VI configuration with Opus or GCAF.",
      },
    ],
    support: {
      phone: "800-695-4377",
      phoneLabel: "Sales and service",
      email: "espinfo@esph.com",
      serviceUrl: "https://esp-global.com/en_US/Contact/Request-Service-Call",
      website: "https://esp-global.com/en_US/IM/Georgia",
      supportNote: "The GCAF listing identifies this number for sales and service.",
    },
  },
  {
    key: "WEP",
    label: "Worldwide Environmental Products",
    models: [
      {
        key: "EIS_6000",
        label: "EIS 6000",
        note: "Worldwide identifies this analyzer as Phase V and VI and GCAF-certified for Georgia.",
      },
    ],
    support: {
      phone: "877-832-7664",
      phoneLabel: "GCAF-listed service line",
      alternatePhone: "800-832-7664",
      alternatePhoneLabel: "Worldwide toll-free support",
      email: "servicesupport@wep-inc.com",
      serviceUrl: "https://www.wep-inc.com/service-support/",
      website: "https://www.wep-inc.com/inspection-maintenance-programs/georgia/",
      supportNote:
        "GCAF lists the service line; Worldwide also publishes its general support contact.",
    },
  },
] as const;

export type AnalyzerManufacturerKey = (typeof ANALYZER_MANUFACTURERS)[number]["key"];

export const ANALYZER_MANUFACTURER_OTHER = "OTHER";
export const ANALYZER_MANUFACTURER_UNKNOWN = "UNKNOWN";
export const ANALYZER_MODEL_OTHER = "OTHER";
export const ANALYZER_MODEL_UNKNOWN = "UNKNOWN";

export const GCAF_STATION_SUPPORT = {
  phone: "800-449-2471",
  email: "industry@cleanairforce.com",
  url: "https://cleanairforce.com/contact-us",
} as const;

export function analyzerManufacturerByKey(key: string) {
  return ANALYZER_MANUFACTURERS.find((manufacturer) => manufacturer.key === key);
}

export function analyzerSupportForManufacturer(manufacturer: string) {
  return ANALYZER_MANUFACTURERS.find((item) => item.label === manufacturer);
}
