import { describe, expect, it } from "vitest";
import {
  PERSONAL_IMAGE_LIMIT,
  PERSONAL_IMAGE_MAX_BYTES,
  PERSONAL_IMAGE_TYPES,
  validPersonalImageName,
  validPersonalImageSignature,
} from "@/modules/personal/image-rules";

describe("personal image attachments", () => {
  it("accepts only supported image formats and matching extensions", () => {
    expect(PERSONAL_IMAGE_TYPES).toEqual(["image/jpeg", "image/png", "image/webp", "image/gif"]);
    expect(validPersonalImageName("photo.jpg", "image/jpeg")).toBe(true);
    expect(validPersonalImageName("photo.png", "image/png")).toBe(true);
    expect(validPersonalImageName("photo.webp", "image/webp")).toBe(true);
    expect(validPersonalImageName("photo.gif", "image/gif")).toBe(true);
    expect(validPersonalImageName("photo.svg", "image/svg+xml")).toBe(false);
    expect(validPersonalImageName("photo.jpg", "image/png")).toBe(false);
  });

  it("checks the bytes match the claimed image type", () => {
    expect(validPersonalImageSignature(Buffer.from([255, 216, 255, 0]), "image/jpeg")).toBe(true);
    expect(
      validPersonalImageSignature(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), "image/png"),
    ).toBe(true);
    expect(validPersonalImageSignature(Buffer.from("RIFF0000WEBP"), "image/webp")).toBe(true);
    expect(validPersonalImageSignature(Buffer.from("GIF89a"), "image/gif")).toBe(true);
    expect(validPersonalImageSignature(Buffer.from("<svg/>"), "image/png")).toBe(false);
  });

  it("sets bounded per-image size and per-item image count", () => {
    expect(PERSONAL_IMAGE_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(PERSONAL_IMAGE_LIMIT).toBe(12);
  });
});
