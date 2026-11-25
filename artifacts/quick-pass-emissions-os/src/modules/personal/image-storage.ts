import { randomUUID } from "node:crypto";
import { Storage } from "@google-cloud/storage";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  PERSONAL_IMAGE_LIMIT,
  PERSONAL_IMAGE_MAX_BYTES,
  personalImageMime,
  validPersonalImageName,
  validPersonalImageSignature,
} from "./image-rules";
import type { PersonalImageView } from "./types";

const targetSchema = z.object({
  targetType: z.enum(["note", "task"]),
  targetId: z.string().min(1).max(160),
});
const prepareSchema = targetSchema.extend({
  filename: z.string().trim().min(1).max(200),
  mimeType: personalImageMime,
  byteSize: z.number().int().positive().max(PERSONAL_IMAGE_MAX_BYTES),
});
type Target = z.infer<typeof targetSchema>;
let storage: Storage | null = null;
function getStorage() {
  storage ??= new Storage({
    projectId: "",
    credentials: {
      audience: "replit",
      subject_token_type: "access_token",
      token_url: "http://127.0.0.1:1106/token",
      type: "external_account",
      credential_source: {
        url: "http://127.0.0.1:1106/credential",
        format: { type: "json", subject_token_field_name: "access_token" },
      },
      universe_domain: "googleapis.com",
    },
  });
  return storage;
}

function privateFile(path: string, userId: string) {
  const root = process.env.PRIVATE_OBJECT_DIR?.replace(/\/+$/, "");
  if (!root || !path.startsWith(`${root}/personal-notes-tasks/${userId}/`))
    throw new Error("Private image storage is unavailable.");
  const parts = path.replace(/^\/+/, "").split("/");
  return getStorage().bucket(parts.shift()!).file(parts.join("/"));
}

async function authorize(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { active: true, role: true },
  });
  if (!user?.active || !["OWNER", "ADMIN"].includes(user.role)) throw new Error("Access denied.");
}

async function assertTarget(userId: string, target: Target, includeDeleted = false) {
  if (target.targetType === "note") {
    const note = await db.personalNote.findFirst({
      where: { id: target.targetId, userId, ...(includeDeleted ? {} : { deletedAt: null }) },
      select: { id: true },
    });
    if (!note) throw new Error("Note unavailable.");
  } else {
    const task = await db.personalTask.findFirst({
      where: { id: target.targetId, userId },
      select: { id: true },
    });
    if (!task) throw new Error("Task unavailable.");
  }
}

async function listImages(userId: string, target: Target): Promise<PersonalImageView[]> {
  if (target.targetType === "note") {
    const rows = await db.personalNoteImage.findMany({
      where: { noteId: target.targetId, note: { userId }, uploadedAt: { not: null } },
      select: { id: true, filename: true, mimeType: true, byteSize: true, uploadedAt: true },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((row) => ({ ...row, uploadedAt: row.uploadedAt!.toISOString() }));
  }
  const rows = await db.personalTaskImage.findMany({
    where: { taskId: target.targetId, task: { userId }, uploadedAt: { not: null } },
    select: { id: true, filename: true, mimeType: true, byteSize: true, uploadedAt: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => ({ ...row, uploadedAt: row.uploadedAt!.toISOString() }));
}

export async function preparePersonalImage(userId: string, input: unknown) {
  const c = prepareSchema.parse(input);
  if (!validPersonalImageName(c.filename, c.mimeType))
    throw new Error("Choose a JPEG, PNG, WEBP or GIF image with a matching filename.");
  await authorize(userId);
  await assertTarget(userId, c);
  const root = process.env.PRIVATE_OBJECT_DIR?.replace(/\/+$/, "");
  if (!root) throw new Error("Private image storage is unavailable.");
  const imageId = randomUUID();
  const path = `${root}/personal-notes-tasks/${userId}/${imageId}`;
  const file = privateFile(path, userId);
  const response = await fetch("http://127.0.0.1:1106/object-storage/signed-object-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bucket_name: file.bucket.name,
      object_name: file.name,
      method: "PUT",
      expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error("Image storage could not prepare an upload.");
  const { signed_url: uploadURL } = (await response.json()) as { signed_url?: string };
  if (!uploadURL) throw new Error("Image storage did not return an upload address.");

  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`personal:${userId}`}, 0))`;
    const current = await tx.user.findUnique({
      where: { id: userId },
      select: { active: true, role: true },
    });
    if (!current?.active || !["OWNER", "ADMIN"].includes(current.role))
      throw new Error("Access denied.");
    if (c.targetType === "note") {
      const target = await tx.personalNote.findFirst({
        where: { id: c.targetId, userId, deletedAt: null },
        select: { id: true },
      });
      if (!target) throw new Error("Note unavailable.");
      const count = await tx.personalNoteImage.count({
        where: {
          noteId: c.targetId,
          OR: [
            { uploadedAt: { not: null } },
            { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
          ],
        },
      });
      if (count >= PERSONAL_IMAGE_LIMIT)
        throw new Error(`An item can have up to ${PERSONAL_IMAGE_LIMIT} images.`);
      await tx.personalNoteImage.create({
        data: {
          id: imageId,
          noteId: c.targetId,
          filename: c.filename.replace(/[^a-zA-Z0-9._ -]/g, "_"),
          mimeType: c.mimeType,
          byteSize: c.byteSize,
          objectPath: path,
        },
      });
    } else {
      const target = await tx.personalTask.findFirst({
        where: { id: c.targetId, userId },
        select: { id: true },
      });
      if (!target) throw new Error("Task unavailable.");
      const count = await tx.personalTaskImage.count({
        where: {
          taskId: c.targetId,
          OR: [
            { uploadedAt: { not: null } },
            { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
          ],
        },
      });
      if (count >= PERSONAL_IMAGE_LIMIT)
        throw new Error(`An item can have up to ${PERSONAL_IMAGE_LIMIT} images.`);
      await tx.personalTaskImage.create({
        data: {
          id: imageId,
          taskId: c.targetId,
          filename: c.filename.replace(/[^a-zA-Z0-9._ -]/g, "_"),
          mimeType: c.mimeType,
          byteSize: c.byteSize,
          objectPath: path,
        },
      });
    }
  });
  return { imageId, uploadURL };
}

export async function completePersonalImage(userId: string, id: string) {
  await authorize(userId);
  const image = await db.personalNoteImage.findFirst({
    where: { id, note: { userId, deletedAt: null } },
  });
  const taskImage = image
    ? null
    : await db.personalTaskImage.findFirst({ where: { id, task: { userId } } });
  const entry = image ?? taskImage;
  if (!entry) throw new Error("Image unavailable.");
  const target: Target = image
    ? { targetType: "note", targetId: image.noteId }
    : { targetType: "task", targetId: taskImage!.taskId };
  if (entry.uploadedAt) return { images: await listImages(userId, target) };

  const pending = privateFile(entry.objectPath, userId);
  const finalPath = `${entry.objectPath}-saved-${randomUUID()}`;
  const finalFile = privateFile(finalPath, userId);
  const [metadata] = await pending.getMetadata();
  if (Number(metadata.size) !== entry.byteSize || metadata.contentType !== entry.mimeType)
    throw new Error("Image size or type differs from the selected file.");
  await pending.copy(finalFile);
  let committed = false;
  try {
    const [finalMetadata] = await finalFile.getMetadata();
    if (
      Number(finalMetadata.size) !== entry.byteSize ||
      finalMetadata.contentType !== entry.mimeType
    )
      throw new Error("Image size or type differs from the selected file.");
    const [header] = await finalFile.download({ start: 0, end: 15 });
    if (!validPersonalImageSignature(header, entry.mimeType))
      throw new Error("Image contents do not match the selected image type.");

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`personal:${userId}`}, 0))`;
      const currentUser = await tx.user.findUnique({
        where: { id: userId },
        select: { active: true, role: true },
      });
      if (!currentUser?.active || !["OWNER", "ADMIN"].includes(currentUser.role))
        throw new Error("Access denied.");
      if (image) {
        const current = await tx.personalNoteImage.findFirst({
          where: { id, note: { userId, deletedAt: null } },
        });
        if (!current) throw new Error("Image unavailable.");
        if (!current.uploadedAt)
          await tx.personalNoteImage.update({
            where: { id },
            data: { objectPath: finalPath, uploadedAt: new Date() },
          });
      } else {
        const current = await tx.personalTaskImage.findFirst({ where: { id, task: { userId } } });
        if (!current) throw new Error("Image unavailable.");
        if (!current.uploadedAt)
          await tx.personalTaskImage.update({
            where: { id },
            data: { objectPath: finalPath, uploadedAt: new Date() },
          });
      }
    });
    committed = true;
    const saved = image
      ? await db.personalNoteImage.findUnique({ where: { id }, select: { objectPath: true } })
      : await db.personalTaskImage.findUnique({ where: { id }, select: { objectPath: true } });
    if (saved?.objectPath !== finalPath) await finalFile.delete({ ignoreNotFound: true });
    await pending.delete({ ignoreNotFound: true }).catch(() => undefined);
  } catch (error) {
    if (!committed) await finalFile.delete({ ignoreNotFound: true }).catch(() => undefined);
    throw error;
  }
  return { images: await listImages(userId, target) };
}

export async function removePersonalImage(userId: string, id: string) {
  await authorize(userId);
  const image = await db.personalNoteImage.findFirst({ where: { id, note: { userId } } });
  const taskImage = image
    ? null
    : await db.personalTaskImage.findFirst({ where: { id, task: { userId } } });
  const entry = image ?? taskImage;
  if (!entry?.uploadedAt) throw new Error("Image unavailable.");
  const target: Target = image
    ? { targetType: "note", targetId: image.noteId }
    : { targetType: "task", targetId: taskImage!.taskId };

  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`personal:${userId}`}, 0))`;
    const currentUser = await tx.user.findUnique({
      where: { id: userId },
      select: { active: true, role: true },
    });
    if (!currentUser?.active || !["OWNER", "ADMIN"].includes(currentUser.role))
      throw new Error("Access denied.");
    if (image) {
      const current = await tx.personalNoteImage.findFirst({ where: { id, note: { userId } } });
      if (!current) throw new Error("Image unavailable.");
      await tx.personalNoteImage.delete({ where: { id } });
    } else {
      const current = await tx.personalTaskImage.findFirst({ where: { id, task: { userId } } });
      if (!current) throw new Error("Image unavailable.");
      await tx.personalTaskImage.delete({ where: { id } });
    }
  });
  await cleanupPersonalImageObjects(userId, [entry.objectPath]);
  return { images: await listImages(userId, target) };
}

export async function cancelPersonalImage(userId: string, id: string) {
  await authorize(userId);
  const image = await db.personalNoteImage.findFirst({ where: { id, note: { userId } } });
  const taskImage = image
    ? null
    : await db.personalTaskImage.findFirst({ where: { id, task: { userId } } });
  const entry = image ?? taskImage;
  if (!entry) throw new Error("Image unavailable.");
  const target: Target = image
    ? { targetType: "note", targetId: image.noteId }
    : { targetType: "task", targetId: taskImage!.taskId };
  let cancelled = false;
  let uploaded = !!entry.uploadedAt;
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`personal:${userId}`}, 0))`;
    const currentUser = await tx.user.findUnique({
      where: { id: userId },
      select: { active: true, role: true },
    });
    if (!currentUser?.active || !["OWNER", "ADMIN"].includes(currentUser.role))
      throw new Error("Access denied.");
    if (image) {
      const current = await tx.personalNoteImage.findFirst({ where: { id, note: { userId } } });
      if (!current) throw new Error("Image unavailable.");
      uploaded = !!current.uploadedAt;
      if (!uploaded) {
        await tx.personalNoteImage.delete({ where: { id } });
        cancelled = true;
      }
    } else {
      const current = await tx.personalTaskImage.findFirst({ where: { id, task: { userId } } });
      if (!current) throw new Error("Image unavailable.");
      uploaded = !!current.uploadedAt;
      if (!uploaded) {
        await tx.personalTaskImage.delete({ where: { id } });
        cancelled = true;
      }
    }
  });
  if (cancelled) await cleanupPersonalImageObjects(userId, [entry.objectPath]);
  return { images: await listImages(userId, target), uploaded };
}

export async function downloadPersonalImage(userId: string, id: string) {
  await authorize(userId);
  const image = await db.personalNoteImage.findFirst({
    where: { id, uploadedAt: { not: null }, note: { userId } },
  });
  const taskImage = image
    ? null
    : await db.personalTaskImage.findFirst({
        where: { id, uploadedAt: { not: null }, task: { userId } },
      });
  const entry = image ?? taskImage;
  if (!entry) throw new Error("Image unavailable.");
  const file = privateFile(entry.objectPath, userId);
  const [metadata] = await file.getMetadata();
  if (
    Number(metadata.size) !== entry.byteSize ||
    Number(metadata.size) > PERSONAL_IMAGE_MAX_BYTES ||
    metadata.contentType !== entry.mimeType
  )
    throw new Error("Image unavailable.");
  const [bytes] = await file.download();
  if (!validPersonalImageSignature(bytes.subarray(0, 16), entry.mimeType))
    throw new Error("Image unavailable.");
  return { image: entry, bytes };
}

/** Remove files after a note or task has been permanently deleted. */
export async function cleanupPersonalImageObjects(userId: string, paths: string[]) {
  if (!paths.length) return;
  const results = await Promise.allSettled(
    paths.map(async (path) => privateFile(path, userId).delete({ ignoreNotFound: true })),
  );
  const failures = results.filter((result) => result.status === "rejected").length;
  if (failures) console.error("Personal image cleanup failed", { failures });
}
