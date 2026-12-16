-- Retire rental agreements, charges, and receipts.
-- CarwashBay remains because maintenance and downtime still reference it.
DROP TABLE IF EXISTS "RentalPayment";
DROP TABLE IF EXISTS "RentalCharge";
DROP TABLE IF EXISTS "BayRentalAgreement";
DROP TYPE IF EXISTS "RentalStatus";
