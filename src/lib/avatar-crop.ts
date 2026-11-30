export const AVATAR_MIN_ZOOM = 1;
export const AVATAR_MAX_ZOOM = 3;
export const AVATAR_ZOOM_STEP = 0.05;
export const AVATAR_OUTPUT_SIZE = 512;
export const AVATAR_STAGE_SIZE = 240;
export const AVATAR_MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface CropParams {
  stageSize: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface CropRect {
  sx: number;
  sy: number;
  sWidth: number;
  sHeight: number;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return AVATAR_MIN_ZOOM;
  return Math.min(AVATAR_MAX_ZOOM, Math.max(AVATAR_MIN_ZOOM, zoom));
}

export function computeCoverDimensions(
  naturalWidth: number,
  naturalHeight: number,
  stageSize: number,
  zoom: number,
): { width: number; height: number } {
  const safeZoom = clampZoom(zoom);
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: stageSize * safeZoom, height: stageSize * safeZoom };
  }
  const baseScale = Math.max(stageSize / naturalWidth, stageSize / naturalHeight);
  const scale = baseScale * safeZoom;
  return {
    width: naturalWidth * scale,
    height: naturalHeight * scale,
  };
}

export function clampOffset(
  offsetX: number,
  offsetY: number,
  naturalWidth: number,
  naturalHeight: number,
  stageSize: number,
  zoom: number,
): { x: number; y: number } {
  const { width, height } = computeCoverDimensions(naturalWidth, naturalHeight, stageSize, zoom);
  const maxX = Math.max(0, (width - stageSize) / 2);
  const maxY = Math.max(0, (height - stageSize) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, offsetX)) || 0,
    y: Math.min(maxY, Math.max(-maxY, offsetY)) || 0,
  };
}

/**
 * Defaults tall portrait photos to upper-portrait framing so faces/heads
 * are centered in the avatar circle instead of chest/neck.
 */
export function computeInitialOffset(
  naturalWidth: number,
  naturalHeight: number,
  stageSize: number,
  zoom: number,
): { x: number; y: number } {
  const { height } = computeCoverDimensions(naturalWidth, naturalHeight, stageSize, zoom);
  if (height <= stageSize + 1) {
    return { x: 0, y: 0 };
  }
  return clampOffset(0, (height - stageSize) * 0.25, naturalWidth, naturalHeight, stageSize, zoom);
}

export function resolveAvatarUploadFormat(blobType?: string | null): {
  ext: "webp" | "jpg" | "png";
  contentType: string;
} {
  const normalized = (blobType ?? "").trim().toLowerCase();
  if (normalized === "image/png") {
    return { ext: "png", contentType: "image/png" };
  }
  if (normalized === "image/jpeg" || normalized === "image/jpg") {
    return { ext: "jpg", contentType: "image/jpeg" };
  }
  return { ext: "webp", contentType: "image/webp" };
}

export function computeCropRect(
  naturalWidth: number,
  naturalHeight: number,
  stageSize: number,
  zoom: number,
  offsetX: number,
  offsetY: number,
): CropRect {
  const { width, height } = computeCoverDimensions(naturalWidth, naturalHeight, stageSize, zoom);
  const clamped = clampOffset(offsetX, offsetY, naturalWidth, naturalHeight, stageSize, zoom);
  const imgLeft = (stageSize - width) / 2 + clamped.x;
  const imgTop = (stageSize - height) / 2 + clamped.y;
  const scaleX = naturalWidth / width;
  const scaleY = naturalHeight / height;
  return {
    sx: Math.max(0, -imgLeft * scaleX),
    sy: Math.max(0, -imgTop * scaleY),
    sWidth: stageSize * scaleX,
    sHeight: stageSize * scaleY,
  };
}

export function validateAvatarFile(file: { type: string; size: number }):
  | { valid: true }
  | { valid: false; title: string; description: string } {
  if (!file.type.startsWith("image/")) {
    return { valid: false, title: "Invalid file", description: "Please select an image file" };
  }
  if (file.size > AVATAR_MAX_FILE_BYTES) {
    return { valid: false, title: "File too large", description: "Maximum size is 5MB" };
  }
  return { valid: true };
}

export async function renderCroppedAvatarBlob(
  image: HTMLImageElement,
  params: CropParams,
  outputSize: number = AVATAR_OUTPUT_SIZE,
  mimeType: string = "image/webp",
  quality: number = 0.9,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize image canvas");
  }

  const rect = computeCropRect(
    image.naturalWidth,
    image.naturalHeight,
    params.stageSize,
    params.zoom,
    params.offsetX,
    params.offsetY,
  );
  ctx.drawImage(image, rect.sx, rect.sy, rect.sWidth, rect.sHeight, 0, 0, outputSize, outputSize);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Failed to export cropped avatar"));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}
