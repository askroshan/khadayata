import { describe, it, expect, vi } from "vitest";
import {
  AVATAR_MIN_ZOOM,
  AVATAR_MAX_ZOOM,
  AVATAR_OUTPUT_SIZE,
  AVATAR_MAX_FILE_BYTES,
  clampZoom,
  computeCoverDimensions,
  clampOffset,
  computeInitialOffset,
  computeCropRect,
  validateAvatarFile,
  resolveAvatarUploadFormat,
  renderCroppedAvatarBlob,
} from "@/lib/avatar-crop";

describe("avatar-crop geometry and canvas helpers (100% coverage)", () => {
  it("clamps zoom values within [MIN, MAX] and handles non-finite numbers", () => {
    expect(clampZoom(0.2)).toBe(AVATAR_MIN_ZOOM);
    expect(clampZoom(1.75)).toBe(1.75);
    expect(clampZoom(10)).toBe(AVATAR_MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(AVATAR_MIN_ZOOM);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(AVATAR_MIN_ZOOM);
  });

  it("computes cover dimensions for landscape, portrait, square, and zero-sized images", () => {
    // Landscape 800x400 on 240 stage at 1x -> height=240, width=480
    expect(computeCoverDimensions(800, 400, 240, 1)).toEqual({ width: 480, height: 240 });
    // Portrait 400x800 on 240 stage at 2x -> width=480, height=960
    expect(computeCoverDimensions(400, 800, 240, 2)).toEqual({ width: 480, height: 960 });
    // Square 500x500 on 240 stage at 1.5x -> 360x360
    expect(computeCoverDimensions(500, 500, 240, 1.5)).toEqual({ width: 360, height: 360 });
    // Degenerate zero dimensions fall back to stageSize
    expect(computeCoverDimensions(0, 0, 240, 1)).toEqual({ width: 240, height: 240 });
  });

  it("clamps pan offsets so image edges never expose empty space inside the stage", () => {
    // Landscape 800x400 on 240 stage at 1x -> width=480 (maxX=120), height=240 (maxY=0)
    expect(clampOffset(500, 50, 800, 400, 240, 1)).toEqual({ x: 120, y: 0 });
    expect(clampOffset(-500, -50, 800, 400, 240, 1)).toEqual({ x: -120, y: 0 });
    expect(clampOffset(40, 0, 800, 400, 240, 1)).toEqual({ x: 40, y: 0 });
  });

  it("computes exact source crop rectangle for centered and panned/zoomed images", () => {
    // Square 1000x1000 on 200 stage at 2x, centered -> 500x500 crop at (250, 250)
    expect(computeCropRect(1000, 1000, 200, 2, 0, 0)).toEqual({
      sx: 250,
      sy: 250,
      sWidth: 500,
      sHeight: 500,
    });
    // Pan right by +100px (moves image right, so crop shifts left to sx=0)
    expect(computeCropRect(1000, 1000, 200, 2, 100, -100)).toEqual({
      sx: 0,
      sy: 500,
      sWidth: 500,
      sHeight: 500,
    });
  });

  it("validates avatar files for image mime type and max size", () => {
    expect(validateAvatarFile({ type: "image/jpeg", size: 1024 })).toEqual({ valid: true });
    expect(validateAvatarFile({ type: "application/pdf", size: 1024 })).toEqual({
      valid: false,
      title: "Invalid file",
      description: "Please select an image file",
    });
    expect(validateAvatarFile({ type: "image/png", size: AVATAR_MAX_FILE_BYTES + 1 })).toEqual({
      valid: false,
      title: "File too large",
      description: "Maximum size is 5MB",
    });
  });

  it("computes upper-portrait initial offset for tall portrait photos and zero offset for square/landscape", () => {
    // Tall portrait 400x800 on 240 stage at 1x -> height=480 (maxY=120), biases upward (y > 0)
    const portraitOffset = computeInitialOffset(400, 800, 240, 1);
    expect(portraitOffset.x).toBe(0);
    expect(portraitOffset.y).toBeGreaterThan(0);
    expect(portraitOffset.y).toBeLessThanOrEqual(120);

    // Square and landscape remain centered
    expect(computeInitialOffset(500, 500, 240, 1)).toEqual({ x: 0, y: 0 });
    expect(computeInitialOffset(800, 400, 240, 1)).toEqual({ x: 0, y: 0 });
  });

  it("resolves upload file extension and contentType from cropped blob MIME type", () => {
    expect(resolveAvatarUploadFormat("image/webp")).toEqual({ ext: "webp", contentType: "image/webp" });
    expect(resolveAvatarUploadFormat("image/png")).toEqual({ ext: "png", contentType: "image/png" });
    expect(resolveAvatarUploadFormat("image/jpeg")).toEqual({ ext: "jpg", contentType: "image/jpeg" });
    expect(resolveAvatarUploadFormat("")).toEqual({ ext: "webp", contentType: "image/webp" });
  });

  it("renders cropped avatar to a Blob via canvas and rejects cleanly on canvas errors", async () => {
    const drawImage = vi.fn();
    const fakeBlob = new Blob(["webp-bytes"], { type: "image/webp" });
    const createElementSpy = vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toBlob: (cb: (b: Blob | null) => void) => cb(fakeBlob),
        } as unknown as HTMLCanvasElement;
      }
      return document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    }) as typeof document.createElement);

    const fakeImg = { naturalWidth: 1000, naturalHeight: 1000 } as HTMLImageElement;
    const blob = await renderCroppedAvatarBlob(fakeImg, {
      stageSize: 200,
      zoom: 2,
      offsetX: 0,
      offsetY: 0,
    });
    expect(blob).toBe(fakeBlob);
    expect(drawImage).toHaveBeenCalledWith(fakeImg, 250, 250, 500, 500, 0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);

    // Error branch 1: getContext returns null
    createElementSpy.mockImplementationOnce((() => ({
      width: 0,
      height: 0,
      getContext: () => null,
    })) as unknown as typeof document.createElement);
    await expect(
      renderCroppedAvatarBlob(fakeImg, { stageSize: 200, zoom: 1, offsetX: 0, offsetY: 0 }),
    ).rejects.toThrow("Could not initialize image canvas");

    // Error branch 2: toBlob returns null
    createElementSpy.mockImplementationOnce((() => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (cb: (b: Blob | null) => void) => cb(null),
    })) as unknown as typeof document.createElement);
    await expect(
      renderCroppedAvatarBlob(fakeImg, { stageSize: 200, zoom: 1, offsetX: 0, offsetY: 0 }),
    ).rejects.toThrow("Failed to export cropped avatar");

    createElementSpy.mockRestore();
  });
});
