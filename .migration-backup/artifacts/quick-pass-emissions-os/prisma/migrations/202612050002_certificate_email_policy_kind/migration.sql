-- Extend the existing allowed policy kinds without altering historical rental policies.
ALTER TABLE "ReminderPolicy" DROP CONSTRAINT "ReminderPolicy_kind_check";
ALTER TABLE "ReminderPolicy" ADD CONSTRAINT "ReminderPolicy_kind_check"
  CHECK ("kind" IN ('MAINTENANCE','CERTIFICATION','DEALER','RENTAL','CERTIFICATE_EMAIL'));
