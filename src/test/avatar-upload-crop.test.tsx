import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AvatarCropDialog } from "@/components/AvatarCropDialog";
import { AvatarUpload } from "@/components/AvatarUpload";
import * as avatarCropLib from "@/lib/avatar-crop";

const mockToast = vi.fn();
const mockUpload = vi.fn();
const mockGetPublicUrl = vi.fn();

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-123" } }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: (...args: unknown[]) => mockUpload(...args),
        getPublicUrl: (...args: unknown[]) => mockGetPublicUrl(...args),
      }),
    },
  },
}));

describe("AvatarCropDialog & AvatarUpload TDD suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:mock-avatar"), writable: true });
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-avatar");
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), writable: true });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
  });

  it("renders crop stage, zoom controls, live page previews, and supports pan/zoom/keyboard/reset/confirm", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();
    const fakeBlob = new Blob(["cropped"], { type: "image/webp" });
    const renderSpy = vi.spyOn(avatarCropLib, "renderCroppedAvatarBlob").mockResolvedValue(fakeBlob);

    render(
      <AvatarCropDialog
        open={true}
        imageSrc="blob:mock-avatar"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    // Live page previews are visible
    expect(screen.getByText(/How it looks on pages/i)).toBeInTheDocument();
    expect(screen.getByText(/Profile Header/i)).toBeInTheDocument();
    expect(screen.getByText(/Matrimonial Card/i)).toBeInTheDocument();
    expect(screen.getByText(/Directory/i)).toBeInTheDocument();

    // Simulate image load with natural dimensions
    const stageImg = screen.getByAltText("Crop preview");
    Object.defineProperty(stageImg, "naturalWidth", { value: 800, configurable: true });
    Object.defineProperty(stageImg, "naturalHeight", { value: 400, configurable: true });
    fireEvent.load(stageImg);

    // Zoom in via button and slider
    fireEvent.click(screen.getByRole("button", { name: /Zoom in/i }));
    const slider = screen.getByLabelText(/Zoom level/i) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "2" } });
    expect(slider.value).toBe("2");

    // Zoom out via button
    fireEvent.click(screen.getByRole("button", { name: /Zoom out/i }));

    // Drag to rearrange on stage
    const stage = screen.getByRole("application", { name: /Avatar crop area/i });
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 120, clientY: 90, pointerId: 1 });
    fireEvent.pointerUp(stage, { pointerId: 1 });

    // Keyboard arrow navigation
    fireEvent.keyDown(stage, { key: "ArrowLeft" });
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "ArrowUp" });
    fireEvent.keyDown(stage, { key: "ArrowDown" });
    fireEvent.keyDown(stage, { key: "Tab" });

    // Reset button restores 1x zoom
    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    expect(slider.value).toBe("1");

    // Confirm crops and invokes onConfirm with Blob
    fireEvent.click(screen.getByRole("button", { name: /Save Avatar/i }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(fakeBlob));

    // Cancel invokes onCancel
    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    expect(onCancel).toHaveBeenCalled();

    renderSpy.mockRestore();
  });

  it("AvatarUpload validates file, opens crop dialog, and uploads cropped WebP avatar", async () => {
    const onUploadComplete = vi.fn();
    mockUpload.mockResolvedValue({ error: null });
    mockGetPublicUrl.mockReturnValue({ data: { publicUrl: "https://cdn.example.com/user-123/avatar.webp" } });
    const fakeBlob = new Blob(["cropped"], { type: "image/webp" });
    const renderSpy = vi.spyOn(avatarCropLib, "renderCroppedAvatarBlob").mockResolvedValue(fakeBlob);

    const { container } = render(
      <AvatarUpload currentUrl={null} onUploadComplete={onUploadComplete} initials="RS" />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    // 1. Rejects non-image file
    fireEvent.change(input, { target: { files: [new File(["x"], "doc.pdf", { type: "application/pdf" })] } });
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Invalid file" }));

    // 2. Rejects oversized file
    const bigFile = new File(["x"], "big.png", { type: "image/png" });
    Object.defineProperty(bigFile, "size", { value: 6 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [bigFile] } });
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "File too large" }));

    // 3. Valid image opens crop dialog and uploads cropped WebP on Save
    const validFile = new File(["img"], "me.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [validFile] } });
    expect(screen.getByText(/Crop & Preview Avatar/i)).toBeInTheDocument();

    const stageImg = screen.getByAltText("Crop preview");
    Object.defineProperty(stageImg, "naturalWidth", { value: 600, configurable: true });
    Object.defineProperty(stageImg, "naturalHeight", { value: 600, configurable: true });
    fireEvent.load(stageImg);

    fireEvent.click(screen.getByRole("button", { name: /Save Avatar/i }));
    await waitFor(() => {
      expect(mockUpload).toHaveBeenCalledWith(
        "user-123/avatar.webp",
        fakeBlob,
        expect.objectContaining({ upsert: true, contentType: "image/webp" }),
      );
      expect(onUploadComplete).toHaveBeenCalledWith(expect.stringContaining("https://cdn.example.com/user-123/avatar.webp?t="));
    });

    // 4. Handles upload error gracefully
    mockUpload.mockResolvedValueOnce({ error: new Error("Storage quota exceeded") });
    fireEvent.change(input, { target: { files: [validFile] } });
    fireEvent.click(screen.getByRole("button", { name: /Save Avatar/i }));
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Upload failed" }));
    });

    // 5. Renders existing currentUrl and triggers file input click on button click
    render(<AvatarUpload currentUrl="https://cdn.example.com/existing.webp" onUploadComplete={onUploadComplete} />);
    expect(screen.getByAltText("Avatar")).toHaveAttribute("src", "https://cdn.example.com/existing.webp");
    fireEvent.click(screen.getAllByRole("button", { name: /Upload profile photo/i })[0]);

    renderSpy.mockRestore();
  });

  it("renders a visible Change/Upload Photo button, matches blob MIME extension, awaits onUploadComplete, and falls back to initials on broken image", async () => {
    const validFile = new File(["img"], "me.jpg", { type: "image/jpeg" });
    const pngBlob = new Blob(["png-bytes"], { type: "image/png" });
    const renderSpy = vi.spyOn(avatarCropLib, "renderCroppedAvatarBlob").mockResolvedValue(pngBlob);
    mockUpload.mockResolvedValue({ error: null });
    mockGetPublicUrl.mockReturnValue({ data: { publicUrl: "https://cdn.example.com/user-123/avatar.png" } });

    const failingSave = vi.fn().mockRejectedValue(new Error("DB update failed"));
    const { container, rerender } = render(
      <AvatarUpload currentUrl="https://cdn.example.com/broken.jpg" onUploadComplete={failingSave} initials="KM" />,
    );

    // Explicit visible action button (not hover-only)
    expect(screen.getByRole("button", { name: /Change Photo/i })).toBeInTheDocument();

    // Broken image falls back to initials and resets when URL changes
    const img = screen.getByAltText("Avatar");
    fireEvent.error(img);
    expect(screen.getByText("KM")).toBeInTheDocument();
    rerender(
      <AvatarUpload currentUrl="https://cdn.example.com/fixed.jpg" onUploadComplete={failingSave} initials="KM" />,
    );
    expect(screen.getByAltText("Avatar")).toHaveAttribute("src", "https://cdn.example.com/fixed.jpg");

    // Upload with PNG fallback blob uses avatar.png and awaits onUploadComplete
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [validFile] } });
    fireEvent.click(screen.getByRole("button", { name: /Save Avatar/i }));

    await waitFor(() => {
      expect(mockUpload).toHaveBeenCalledWith(
        "user-123/avatar.png",
        pngBlob,
        expect.objectContaining({ upsert: true, contentType: "image/png" }),
      );
      expect(failingSave).toHaveBeenCalled();
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Upload failed" }));
    });
    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Photo uploaded!" }));
    // Crop dialog stays open so user can retry when DB save fails
    expect(screen.getByText(/Crop & Preview Avatar/i)).toBeInTheDocument();

    renderSpy.mockRestore();
  });
});
