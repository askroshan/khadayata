import { useState, useRef, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Camera, Loader as Loader2 } from "lucide-react";
import { validateAvatarFile, resolveAvatarUploadFormat } from "@/lib/avatar-crop";
import { AvatarCropDialog } from "@/components/AvatarCropDialog";
import { safeErrorMessage } from "@/lib/error-utils";

interface AvatarUploadProps {
  currentUrl?: string | null;
  onUploadComplete: (url: string) => void | Promise<void>;
  size?: "sm" | "md" | "lg";
  initials?: string;
  showButton?: boolean;
  buttonLabel?: string;
}

const SIZES = {
  sm: "w-12 h-12 text-sm",
  md: "w-20 h-20 text-xl",
  lg: "w-28 h-28 text-2xl",
};

export function AvatarUpload({
  currentUrl,
  onUploadComplete,
  size = "md",
  initials = "?",
  showButton = true,
  buttonLabel,
}: AvatarUploadProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [uploading, setUploading] = useState(false);
  const [pendingSrc, setPendingSrc] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setImgError(false);
  }, [currentUrl]);

  useEffect(() => {
    return () => {
      if (pendingSrc) URL.revokeObjectURL(pendingSrc);
    };
  }, [pendingSrc]);

  const closeCropper = () => {
    if (pendingSrc) URL.revokeObjectURL(pendingSrc);
    setPendingSrc(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;

    const check = validateAvatarFile(file);
    if (!check.valid) {
      toast({ title: check.title, description: check.description, variant: "destructive" });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setPendingSrc(objectUrl);
  };

  const handleCropConfirm = async (blob: Blob) => {
    if (!user) return;
    setUploading(true);
    try {
      const { ext, contentType } = resolveAvatarUploadFormat(blob.type);
      const filePath = `${user.id}/avatar.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from("avatars")
        .upload(filePath, blob, { upsert: true, contentType });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from("avatars")
        .getPublicUrl(filePath);

      const urlWithTimestamp = `${publicUrl}?t=${Date.now()}`;
      await onUploadComplete(urlWithTimestamp);
      toast({ title: "Photo uploaded!" });
      closeCropper();
    } catch (err: unknown) {
      toast({
        title: "Upload failed",
        description: safeErrorMessage(err, "Could not update profile photo."),
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const showImage = Boolean(currentUrl && !imgError);
  const resolvedButtonLabel = buttonLabel ?? (currentUrl ? "Change Photo" : "Upload Photo");

  return (
    <div className="inline-flex flex-col items-center gap-2">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileSelect}
        disabled={uploading}
      />
      <div className="relative group">
        {showImage ? (
          <img
            src={currentUrl!}
            alt="Avatar"
            onError={() => setImgError(true)}
            className={`${SIZES[size]} rounded-full object-cover object-top border-4 border-background shadow-lg bg-muted`}
          />
        ) : (
          <div className={`${SIZES[size]} rounded-full gradient-hero flex items-center justify-center text-primary-foreground font-bold border-4 border-background shadow-lg`}>
            {initials}
          </div>
        )}
        <button
          type="button"
          aria-label="Upload profile photo"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="absolute inset-0 rounded-full bg-foreground/45 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity flex items-center justify-center cursor-pointer"
        >
          {uploading ? (
            <Loader2 className="w-6 h-6 text-primary-foreground animate-spin" />
          ) : (
            <Camera className="w-6 h-6 text-primary-foreground" />
          )}
        </button>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 right-0 w-7 h-7 rounded-full bg-primary text-primary-foreground border-2 border-background shadow flex items-center justify-center"
        >
          {uploading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Camera className="w-3.5 h-3.5" />
          )}
        </span>
      </div>

      {showButton && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-[44px] h-11 px-3 text-xs"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
        >
          <Camera className="w-3.5 h-3.5 mr-1.5" />
          {uploading ? "Uploading..." : resolvedButtonLabel}
        </Button>
      )}

      <AvatarCropDialog
        open={Boolean(pendingSrc)}
        imageSrc={pendingSrc}
        saving={uploading}
        onConfirm={handleCropConfirm}
        onCancel={closeCropper}
      />
    </div>
  );
}
