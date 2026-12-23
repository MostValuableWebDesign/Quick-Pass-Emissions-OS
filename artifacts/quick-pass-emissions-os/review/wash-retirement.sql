-- Separate retirement review. The approved deletion set is empty.
-- Read-only. Any surviving history or shared reference requires a new review.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
DO $review$
BEGIN
  IF EXISTS (SELECT FROM public."CarwashBay")
    OR EXISTS (SELECT FROM public."ChemicalItem")
    OR EXISTS (SELECT FROM public."ChemicalMovement")
    OR EXISTS (SELECT FROM public."ChemicalSensor")
    OR EXISTS (SELECT FROM public."ChemicalSensorCredential")
    OR EXISTS (SELECT FROM public."ChemicalSensorEvent")
    OR EXISTS (SELECT FROM public."ChemicalSensorIncident")
    OR EXISTS (SELECT FROM public."ChemicalSensorRate")
    OR EXISTS (SELECT FROM public."Equipment" WHERE "bayId" IS NOT NULL
        OR category IN ('PUMP','HOSE','BRUSH','NOZZLE','DISPENSER','DRAIN_PIT'))
    OR EXISTS (SELECT FROM public."SupportAssociation" WHERE "bayId" IS NOT NULL)
    OR EXISTS (SELECT FROM public."MaintenanceTicket" WHERE "bayId" IS NOT NULL)
    OR EXISTS (SELECT FROM public."MaintenancePlan" WHERE "bayId" IS NOT NULL)
    OR EXISTS (SELECT FROM public."DowntimeEvent" WHERE "bayId" IS NOT NULL)
    OR EXISTS (SELECT FROM public."Notification" WHERE "sensorIncidentId" IS NOT NULL)
  THEN RAISE EXCEPTION 'Retired data or shared references present. Preserve and review separately.';
  END IF;
END
$review$;
ROLLBACK;
