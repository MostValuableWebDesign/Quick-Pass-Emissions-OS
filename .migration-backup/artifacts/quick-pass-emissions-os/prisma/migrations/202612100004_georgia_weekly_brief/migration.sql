CREATE TABLE "GeorgiaBriefIssue" (
    "week" TEXT NOT NULL,
    "coverageStart" TEXT NOT NULL,
    "coverageEnd" TEXT NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "sourceChecks" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 0,
    "checkedAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeorgiaBriefIssue_pkey" PRIMARY KEY ("week")
);
