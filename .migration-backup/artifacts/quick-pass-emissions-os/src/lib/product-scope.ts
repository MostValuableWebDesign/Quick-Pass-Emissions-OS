import type { Prisma } from "@prisma/client";

/** Product scope, not tenant configuration: Car Wash is retired for every account.
 * Historical rows stay intact. Keep unassigned shared/property assets and tag renewal.
 */
export const RETIRED_WASH_AREAS = ["SELF_SERVICE_WASH", "DETAIL_RENTALS", "CARWASH", "CAR_WASH"];
export const WASH_EQUIPMENT_CATEGORIES = [
  "PUMP",
  "HOSE",
  "BRUSH",
  "NOZZLE",
  "DISPENSER",
  "DRAIN_PIT",
];
export const RETIRED_WASH_ROOTS = ["/carwash", "/chemicals", "/rentals"];
export const RETIRED_WASH_MESSAGE =
  "Car Wash features have been retired. Historical records are preserved. Use the Manager Dashboard for emissions operations.";
const washTaskMarkers = [
  "carwash",
  "car wash",
  "self-service wash",
  "detail bay",
  "detailing bay",
  "detail rental",
  "wash pump",
  "wash chemical",
  "chemical level",
  "chemical inventory",
  "drain pit",
  "foam soap",
  "tire cleaner",
  "clear wax",
];
const washTaskTitles = washTaskMarkers.map((contains) => ({
  title: { contains, mode: "insensitive" as const },
}));
const washTaskDescriptions = washTaskMarkers.map((contains) => ({
  description: { contains, mode: "insensitive" as const },
}));
const sharedTaskDescriptions = ["emissions", "analyzer", "kiosk", "tag renewal", "certificate"].map(
  (contains) => ({ description: { contains, mode: "insensitive" as const } }),
);

export const emissionsEquipmentWhere: Prisma.EquipmentWhereInput = {
  bayId: null,
  category: { notIn: ["PUMP", "HOSE", "BRUSH", "NOZZLE", "DISPENSER", "DRAIN_PIT"] },
};
export const emissionsMaintenanceWhere: Prisma.MaintenanceTicketWhereInput = {
  bayId: null,
  equipment: { is: emissionsEquipmentWhere },
  AND: [{ NOT: { OR: washTaskTitles } }],
};
export const emissionsPlanWhere: Prisma.MaintenancePlanWhereInput = {
  bayId: null,
  equipment: { is: emissionsEquipmentWhere },
  AND: [{ NOT: { OR: washTaskTitles } }],
};
export const emissionsDowntimeWhere: Prisma.DowntimeEventWhereInput = {
  bayId: null,
  equipment: { is: emissionsEquipmentWhere },
};
export const emissionsTemplateWhere: Prisma.TaskTemplateWhereInput = {
  area: { notIn: RETIRED_WASH_AREAS },
  AND: [
    ...RETIRED_WASH_ROOTS.map((root) => ({ NOT: { sourceHref: { startsWith: root } } })),
    { NOT: { OR: washTaskTitles } },
    { NOT: { AND: [{ OR: washTaskDescriptions }, { NOT: { OR: sharedTaskDescriptions } }] } },
  ],
};
export const emissionsTaskWhere: Prisma.TaskInstanceWhereInput = {
  area: { notIn: RETIRED_WASH_AREAS },
  AND: [
    ...RETIRED_WASH_ROOTS.map((root) => ({ NOT: { sourceHref: { startsWith: root } } })),
    { NOT: { OR: washTaskTitles } },
    { template: { is: emissionsTemplateWhere } },
    { chemicalSensorIncident: { is: null } },
  ],
};
export const emissionsNotificationWhere: Prisma.NotificationWhereInput = {
  sensorIncidentId: null,
  AND: [
    { OR: [{ taskId: null }, { task: { is: emissionsTaskWhere } }] },
    { OR: [{ maintenanceId: null }, { maintenance: { is: emissionsMaintenanceWhere } }] },
  ],
};
export function isEmissionsAsset(asset: { bayId: string | null; category: string }) {
  return !asset.bayId && !WASH_EQUIPMENT_CATEGORIES.includes(asset.category);
}
export function retiredWashPath(path: string) {
  const clean = path.split(/[?#]/)[0];
  return RETIRED_WASH_ROOTS.some((root) => clean === root || clean.startsWith(`${root}/`));
}
