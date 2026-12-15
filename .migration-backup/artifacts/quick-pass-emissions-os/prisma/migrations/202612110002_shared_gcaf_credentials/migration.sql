-- CreateTable
CREATE TABLE "SharedGcafCredential" (
    "id" TEXT NOT NULL,
    "sealedCredentials" TEXT NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharedGcafCredential_pkey" PRIMARY KEY ("id")
);
