"use client";
import { useEffect, useRef } from "react";

export function WorkspaceLogo({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const pixels = Uint8ClampedArray.from(atob(value), (c) => c.charCodeAt(0));
    if (pixels.length === 160 * 64 * 4)
      ref.current
        ?.getContext("2d")
        ?.putImageData(new ImageData(pixels, 160, 64), 0, 0);
  }, [value]);
  return (
    <canvas
      aria-hidden="true"
      width={160}
      height={64}
      className={className}
      ref={ref}
    />
  );
}

export async function logoPixels(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 2000000
  )
    throw Error();
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 64;
    const pen = canvas.getContext("2d")!;
    const scale = Math.min(160 / image.width, 64 / image.height);
    const w = image.width * scale,
      h = image.height * scale;
    pen.drawImage(image, (160 - w) / 2, (64 - h) / 2, w, h);
    return btoa(String.fromCharCode(...pen.getImageData(0, 0, 160, 64).data));
  } finally {
    image.close();
  }
}
