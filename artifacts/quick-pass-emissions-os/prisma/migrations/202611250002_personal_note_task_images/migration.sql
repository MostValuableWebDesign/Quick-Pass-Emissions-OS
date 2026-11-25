CREATE TABLE "PersonalNoteImage" (
 "id" TEXT PRIMARY KEY,
 "noteId" TEXT NOT NULL REFERENCES "PersonalNote"("id") ON DELETE CASCADE,
 "filename" TEXT NOT NULL,
 "mimeType" TEXT NOT NULL CHECK ("mimeType" IN ('image/jpeg','image/png','image/webp','image/gif')),
 "byteSize" INTEGER NOT NULL CHECK ("byteSize" > 0 AND "byteSize" <= 20971520),
 "objectPath" TEXT NOT NULL UNIQUE,
 "uploadedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PersonalNoteImage_noteId_createdAt_idx" ON "PersonalNoteImage"("noteId","createdAt");

CREATE TABLE "PersonalTaskImage" (
 "id" TEXT PRIMARY KEY,
 "taskId" TEXT NOT NULL REFERENCES "PersonalTask"("id") ON DELETE CASCADE,
 "filename" TEXT NOT NULL,
 "mimeType" TEXT NOT NULL CHECK ("mimeType" IN ('image/jpeg','image/png','image/webp','image/gif')),
 "byteSize" INTEGER NOT NULL CHECK ("byteSize" > 0 AND "byteSize" <= 20971520),
 "objectPath" TEXT NOT NULL UNIQUE,
 "uploadedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PersonalTaskImage_taskId_createdAt_idx" ON "PersonalTaskImage"("taskId","createdAt");
