import { z } from "zod";

export const PERSONAL_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const PERSONAL_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const PERSONAL_IMAGE_LIMIT = 12;

export const personalImageMime = z.enum(PERSONAL_IMAGE_TYPES);

const extensions: Record<(typeof PERSONAL_IMAGE_TYPES)[number], RegExp> = {
  "image/jpeg": /\.jpe?g$/i,
  "image/png": /\.png$/i,
  "image/webp": /\.webp$/i,
  "image/gif": /\.gif$/i,
};

export function validPersonalImageName(filename: string, mimeType: string) {
  return (
    personalImageMime.safeParse(mimeType).success &&
    extensions[mimeType as keyof typeof extensions]?.test(filename)
  );
}

export function validPersonalImageSignature(bytes: Buffer, mimeType: string) {
  if (mimeType === "image/jpeg")
    return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mimeType === "image/png")
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === "image/webp")
    return (
      bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP"
    );
  return mimeType === "image/gif" && ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString());
}
