"use client";

import { useRef, useState } from "react";
import type { PersonalImageView } from "@/modules/personal/types";
import {
  PERSONAL_IMAGE_LIMIT,
  PERSONAL_IMAGE_MAX_BYTES,
  PERSONAL_IMAGE_TYPES,
} from "@/modules/personal/image-rules";

type TargetType = "note" | "task";
type Uploading = { key: string; name: string; percent: number; error: string; file: File };

async function postImage(body: Record<string, unknown>) {
  let response: Response;
  try {
    response = await fetch("/api/personal/attachments", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection.");
  }
  const result = (await response.json().catch(() => ({}))) as {
    error?: string;
    imageId?: string;
    uploadURL?: string;
    images?: PersonalImageView[];
    uploaded?: boolean;
  };
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

async function uploadImage(
  targetType: TargetType,
  targetId: string,
  file: File,
  onProgress: (percent: number) => void,
) {
  let imageId: string | undefined;
  try {
    const prepared = await postImage({
      op: "prepare",
      targetType,
      targetId,
      filename: file.name,
      mimeType: file.type,
      byteSize: file.size,
    });
    imageId = prepared.imageId;
    if (!imageId || !prepared.uploadURL)
      throw new Error("The server did not return an upload address.");
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", prepared.uploadURL as string);
      xhr.setRequestHeader("Content-Type", file.type);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new Error(`Storage rejected the image (${xhr.status}).`));
      xhr.onerror = () => reject(new Error("Upload interrupted. Try again."));
      xhr.send(file);
    });
    const complete = await postImage({ op: "complete", id: imageId });
    if (!complete.images) throw new Error("The uploaded image could not be confirmed.");
    return complete.images;
  } catch (cause) {
    if (imageId) {
      try {
        const cancelled = await postImage({ op: "cancel", id: imageId });
        if (cancelled.uploaded && cancelled.images) return cancelled.images;
      } catch {
        // Preserve the original upload error; an interrupted cleanup can be retried with the upload.
      }
    }
    throw cause;
  }
}

export function ImageAttachments({
  targetType,
  targetId,
  images,
  readOnly = false,
  onChange,
}: {
  targetType: TargetType;
  targetId: string;
  images: PersonalImageView[];
  readOnly?: boolean;
  onChange: (images: PersonalImageView[]) => void;
}) {
  const [uploads, setUploads] = useState<Uploading[]>([]);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const available = Math.max(0, PERSONAL_IMAGE_LIMIT - images.length - uploads.length);

  const updateUpload = (key: string, patch: Partial<Uploading>) =>
    setUploads((items) => items.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  const startUpload = async (file: File, key = `${file.name}-${crypto.randomUUID()}`) => {
    setUploads((items) => [...items, { key, name: file.name, percent: 0, error: "", file }]);
    try {
      onChange(
        await uploadImage(targetType, targetId, file, (percent) => updateUpload(key, { percent })),
      );
      setUploads((items) => items.filter((item) => item.key !== key));
    } catch (cause) {
      updateUpload(key, {
        error: cause instanceof Error ? cause.message : "Image upload failed.",
      });
    }
  };

  const onPick = (files: FileList | null) => {
    setError("");
    const selected = Array.from(files ?? []);
    if (selected.length > available) {
      setError(`You can attach up to ${PERSONAL_IMAGE_LIMIT} images to this ${targetType}.`);
    }
    selected.slice(0, available).forEach((file) => {
      if (!PERSONAL_IMAGE_TYPES.includes(file.type as (typeof PERSONAL_IMAGE_TYPES)[number])) {
        setError(`${file.name}: choose a JPEG, PNG, WEBP or GIF image.`);
      } else if (file.size > PERSONAL_IMAGE_MAX_BYTES) {
        setError(`${file.name} is larger than the 20 MB limit.`);
      } else {
        void startUpload(file);
      }
    });
    if (inputRef.current) inputRef.current.value = "";
  };

  const removeImage = async (image: PersonalImageView) => {
    if (!window.confirm(`Remove ${image.filename} from this ${targetType}?`)) return;
    setError("");
    try {
      const result = await postImage({ op: "delete", id: image.id });
      if (!result.images) throw new Error("The image could not be removed.");
      onChange(result.images);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The image could not be removed.");
    }
  };

  return (
    <section className="pw-images" aria-label="Image attachments">
      <div className="pw-images-head">
        <div>
          <h3>
            Images{" "}
            <span>
              {images.length} / {PERSONAL_IMAGE_LIMIT}
            </span>
          </h3>
          <p>Private to you · JPEG, PNG, WEBP or GIF · up to 20 MB each</p>
        </div>
        {!readOnly && (
          <label className="pw-btn pw-btn-sm pw-btn-quiet pw-image-pick">
            Add image
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
              multiple
              disabled={available === 0}
              onChange={(event) => onPick(event.target.files)}
              aria-label={`Add images to ${targetType}`}
              data-testid={`input-${targetType}-image`}
            />
          </label>
        )}
      </div>
      {error && (
        <p className="pw-error-text" role="alert">
          {error}
        </p>
      )}
      {uploads.map((upload) => (
        <div className={`pw-image-upload ${upload.error ? "is-err" : ""}`} key={upload.key}>
          <span>{upload.name}</span>
          {upload.error ? (
            <>
              <em role="alert">{upload.error}</em>
              <button
                type="button"
                className="pw-link"
                onClick={() => {
                  setUploads((items) => items.filter((item) => item.key !== upload.key));
                  void startUpload(upload.file, upload.key);
                }}
              >
                Retry
              </button>
              <button
                type="button"
                className="pw-link"
                onClick={() =>
                  setUploads((items) => items.filter((item) => item.key !== upload.key))
                }
              >
                Dismiss
              </button>
            </>
          ) : (
            <span
              className="pw-image-progress"
              role="progressbar"
              aria-valuenow={upload.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <i style={{ transform: `scaleX(${upload.percent / 100})` }} />
            </span>
          )}
        </div>
      ))}
      {images.length > 0 ? (
        <div className="pw-image-grid">
          {images.map((image) => (
            <figure key={image.id} className="pw-image-card">
              <a href={`/api/personal/attachments/${image.id}`} target="_blank" rel="noreferrer">
                {/* Authenticated same-origin route keeps these images private. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/personal/attachments/${image.id}`}
                  alt={image.filename}
                  loading="lazy"
                />
              </a>
              <figcaption>
                <a href={`/api/personal/attachments/${image.id}`} target="_blank" rel="noreferrer">
                  {image.filename}
                </a>
                {!readOnly && (
                  <button type="button" className="pw-link" onClick={() => void removeImage(image)}>
                    Remove
                  </button>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        !uploads.length && (
          <p className="pw-images-empty">Attach photos or other images for reference.</p>
        )
      )}
    </section>
  );
}
