import { useState, useRef, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ZoomIn, ZoomOut, RotateCcw, Move } from "lucide-react";
import {
  AVATAR_MIN_ZOOM,
  AVATAR_MAX_ZOOM,
  AVATAR_ZOOM_STEP,
  AVATAR_STAGE_SIZE,
  clampZoom,
  computeCoverDimensions,
  clampOffset,
  computeInitialOffset,
  renderCroppedAvatarBlob,
} from "@/lib/avatar-crop";

interface AvatarCropDialogProps {
  open: boolean;
  imageSrc: string | null;
  saving?: boolean;
  onConfirm: (blob: Blob) => Promise<void> | void;
  onCancel: () => void;
}

const KEYBOARD_PAN_STEP = 8;

function PreviewAvatar({
  imageSrc,
  naturalSize,
  zoom,
  offset,
  previewSize,
}: {
  imageSrc: string;
  naturalSize: { width: number; height: number };
  zoom: number;
  offset: { x: number; y: number };
  previewSize: number;
}) {
  const ratio = previewSize / AVATAR_STAGE_SIZE;
  const dims = computeCoverDimensions(naturalSize.width, naturalSize.height, AVATAR_STAGE_SIZE, zoom);
  return (
    <div
      className="relative overflow-hidden rounded-full bg-muted border-2 border-background shadow-md shrink-0"
      style={{ width: previewSize, height: previewSize }}
    >
      <img
        src={imageSrc}
        alt=""
        draggable={false}
        className="max-w-none select-none pointer-events-none absolute top-1/2 left-1/2"
        style={{
          width: dims.width * ratio,
          height: dims.height * ratio,
          transform: `translate(-50%, -50%) translate(${offset.x * ratio}px, ${offset.y * ratio}px)`,
        }}
      />
    </div>
  );
}

export function AvatarCropDialog({
  open,
  imageSrc,
  saving = false,
  onConfirm,
  onCancel,
}: AvatarCropDialogProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [naturalSize, setNaturalSize] = useState({ width: AVATAR_STAGE_SIZE, height: AVATAR_STAGE_SIZE });
  const [zoom, setZoom] = useState(AVATAR_MIN_ZOOM);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setZoom(AVATAR_MIN_ZOOM);
      setOffset({ x: 0, y: 0 });
      setCropError(null);
    }
  }, [open, imageSrc]);

  const applyZoom = (nextZoom: number) => {
    const clampedZ = clampZoom(nextZoom);
    setZoom(clampedZ);
    setOffset((prev) => clampOffset(prev.x, prev.y, naturalSize.width, naturalSize.height, AVATAR_STAGE_SIZE, clampedZ));
  };

  const applyOffset = (nextX: number, nextY: number) => {
    setOffset(clampOffset(nextX, nextY, naturalSize.width, naturalSize.height, AVATAR_STAGE_SIZE, zoom));
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const el = e.currentTarget;
    const nw = el.naturalWidth || AVATAR_STAGE_SIZE;
    const nh = el.naturalHeight || AVATAR_STAGE_SIZE;
    setNaturalSize({ width: nw, height: nh });
    setOffset(computeInitialOffset(nw, nh, AVATAR_STAGE_SIZE, AVATAR_MIN_ZOOM));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    applyOffset(dragStartRef.current.ox + dx, dragStartRef.current.oy + dy);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      applyOffset(offset.x - KEYBOARD_PAN_STEP, offset.y);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      applyOffset(offset.x + KEYBOARD_PAN_STEP, offset.y);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      applyOffset(offset.x, offset.y - KEYBOARD_PAN_STEP);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      applyOffset(offset.x, offset.y + KEYBOARD_PAN_STEP);
    }
  };

  const handleReset = () => {
    setZoom(AVATAR_MIN_ZOOM);
    setOffset(computeInitialOffset(naturalSize.width, naturalSize.height, AVATAR_STAGE_SIZE, AVATAR_MIN_ZOOM));
  };

  const handleConfirm = async () => {
    if (!imgRef.current) return;
    setCropError(null);
    try {
      const blob = await renderCroppedAvatarBlob(imgRef.current, {
        stageSize: AVATAR_STAGE_SIZE,
        zoom,
        offsetX: offset.x,
        offsetY: offset.y,
      });
      await onConfirm(blob);
    } catch (err) {
      setCropError(err instanceof Error ? err.message : "Could not process image.");
    }
  };

  const dims = computeCoverDimensions(naturalSize.width, naturalSize.height, AVATAR_STAGE_SIZE, zoom);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onCancel(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Crop &amp; Preview Avatar</DialogTitle>
          <DialogDescription>
            Drag or use arrow keys to reposition, zoom to frame your face, and preview how it appears across pages.
          </DialogDescription>
        </DialogHeader>

        {imageSrc && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start py-2">
            {/* Interactive Crop Stage */}
            <div className="flex flex-col items-center gap-4">
              <div
                role="application"
                tabIndex={0}
                aria-label="Avatar crop area. Drag or use arrow keys to reposition."
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onKeyDown={handleKeyDown}
                className={`relative overflow-hidden rounded-full border-4 border-primary/40 bg-muted shadow-inner touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
                style={{ width: AVATAR_STAGE_SIZE, height: AVATAR_STAGE_SIZE }}
              >
                <img
                  ref={imgRef}
                  src={imageSrc}
                  alt="Crop preview"
                  draggable={false}
                  onLoad={handleImageLoad}
                  className="max-w-none select-none pointer-events-none absolute top-1/2 left-1/2"
                  style={{
                    width: dims.width,
                    height: dims.height,
                    transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px)`,
                  }}
                />
              </div>

              <div className="w-full space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <Label htmlFor="avatar-zoom-slider" className="text-xs font-medium text-foreground">
                    Zoom ({zoom.toFixed(2)}x)
                  </Label>
                  <span className="inline-flex items-center gap-1">
                    <Move className="w-3 h-3" /> Drag to rearrange
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-11 w-11 shrink-0"
                    aria-label="Zoom out"
                    onClick={() => applyZoom(zoom - 0.2)}
                    disabled={zoom <= AVATAR_MIN_ZOOM}
                  >
                    <ZoomOut className="w-4 h-4" />
                  </Button>
                  <input
                    id="avatar-zoom-slider"
                    aria-label="Zoom level"
                    type="range"
                    min={AVATAR_MIN_ZOOM}
                    max={AVATAR_MAX_ZOOM}
                    step={AVATAR_ZOOM_STEP}
                    value={zoom}
                    onChange={(e) => applyZoom(Number(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-11 w-11 shrink-0"
                    aria-label="Zoom in"
                    onClick={() => applyZoom(zoom + 0.2)}
                    disabled={zoom >= AVATAR_MAX_ZOOM}
                  >
                    <ZoomIn className="w-4 h-4" />
                  </Button>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={handleReset} className="w-full h-9 text-xs">
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" /> Reset Position &amp; Zoom
                </Button>
              </div>
            </div>

            {/* Live Page Context Previews */}
            <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                How it looks on pages
              </p>

              {/* Profile Header Preview */}
              <div className="rounded-lg border border-border bg-background p-3">
                <p className="text-[11px] font-medium text-muted-foreground mb-2">Profile Header</p>
                <div className="flex items-center gap-3">
                  <PreviewAvatar
                    imageSrc={imageSrc}
                    naturalSize={naturalSize}
                    zoom={zoom}
                    offset={offset}
                    previewSize={72}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">Your Name</p>
                    <p className="text-xs text-muted-foreground truncate">Khadayata Member</p>
                  </div>
                </div>
              </div>

              {/* Matrimonial Card Preview */}
              <div className="rounded-lg border border-border bg-background overflow-hidden">
                <div className="h-8 gradient-jewel" />
                <div className="px-3 pb-3 -mt-6 relative z-10 flex items-end gap-2.5">
                  <PreviewAvatar
                    imageSrc={imageSrc}
                    naturalSize={naturalSize}
                    zoom={zoom}
                    offset={offset}
                    previewSize={56}
                  />
                  <div className="pb-0.5 min-w-0">
                    <p className="text-xs font-semibold truncate">Matrimonial Card</p>
                    <p className="text-[10px] text-muted-foreground truncate">Chapter &amp; Details</p>
                  </div>
                </div>
              </div>

              {/* Directory / Nav Chip Preview */}
              <div className="rounded-lg border border-border bg-background p-2.5 flex items-center gap-2.5">
                <PreviewAvatar
                  imageSrc={imageSrc}
                  naturalSize={naturalSize}
                  zoom={zoom}
                  offset={offset}
                  previewSize={36}
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium truncate">Directory &amp; Navigation</p>
                  <p className="text-[10px] text-muted-foreground truncate">Compact avatar chip</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {cropError && (
          <p role="alert" className="text-xs text-destructive font-medium">
            {cropError}
          </p>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={handleConfirm} disabled={saving || !imageSrc} className="gradient-hero text-primary-foreground">
            {saving ? "Saving..." : "Save Avatar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
