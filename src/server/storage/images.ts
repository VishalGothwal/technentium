import "server-only";
import { randomUUID } from "node:crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { fileTypeFromBuffer } from "file-type";
import { onWorkers } from "@/server/db";
import { AppError } from "@/server/errors";

// Vercel refuses request bodies over 4.5 MB before our code runs, so the limit must stay under that.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGE_EDGE = 2000;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

export type ProcessedImage = { key: string; body: Buffer; mime: "image/webp"; width: number; height: number; sizeBytes: number };

/**
 * Validate by content (magic bytes), not by extension or client-declared type, then re-encode.
 * Re-encoding strips EXIF (including GPS location) and neutralises polyglot files (§13.2).
 */
export async function processImageUpload(input: Buffer, prefix: string): Promise<ProcessedImage> {
  if (input.byteLength === 0) throw new AppError("VALIDATION", "errors.upload.empty");
  if (input.byteLength > MAX_UPLOAD_BYTES) throw new AppError("VALIDATION", "errors.upload.tooLarge");

  const type = await fileTypeFromBuffer(input);
  if (!type || !ALLOWED.has(type.mime)) throw new AppError("VALIDATION", "errors.upload.type");

  let out: { data: Buffer; info: { width: number; height: number } };
  try {
    out = onWorkers ? await reencodeOnCloudflare(input) : await reencodeWithSharp(input);
  } catch {
    throw new AppError("VALIDATION", "errors.upload.corrupt");
  }

  return {
    key: `${prefix}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.webp`,
    body: out.data,
    mime: "image/webp",
    width: out.info.width,
    height: out.info.height,
    sizeBytes: out.data.byteLength,
  };
}

async function reencodeWithSharp(input: Buffer) {
  // Loaded only under Node: sharp is a native module that cannot run on Cloudflare Workers.
  const { default: sharp } = await import("sharp");
  return sharp(input, { limitInputPixels: 40_000_000 })
    .rotate() // honour orientation before metadata is dropped
    .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
}

/** The Workers `IMAGES` binding (wrangler.jsonc); only the calls used here. */
type ImagesBinding = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(t: { width: number; height: number; fit: "scale-down" }): {
      output(o: { format: "image/webp"; quality: number }): Promise<{ response(): Response }>;
    };
  };
  info(stream: ReadableStream<Uint8Array>): Promise<{ width?: number; height?: number }>;
};

/** Cloudflare Images applies EXIF orientation and WebP output carries no metadata, matching the sharp path. */
async function reencodeOnCloudflare(input: Buffer) {
  const images = (getCloudflareContext().env as unknown as { IMAGES: ImagesBinding }).IMAGES;
  const stream = () => new Blob([new Uint8Array(input)]).stream();
  const result = await images
    .input(stream())
    .transform({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: "scale-down" })
    .output({ format: "image/webp", quality: 82 });
  const data = Buffer.from(await result.response().arrayBuffer());
  const info = await images.info(new Blob([new Uint8Array(data)]).stream());
  if (!info.width || !info.height) throw new Error("no dimensions");
  return { data, info: { width: info.width, height: info.height } };
}
