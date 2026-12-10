import { Button } from "@/components/ui/button";
import { masqueradeBannerCopy } from "@/lib/masquerade";

export function MasqueradeBanner({
  targetLabel,
  onSwitchBack,
  pending = false,
  error = null,
}: {
  targetLabel: string;
  onSwitchBack: () => void;
  pending?: boolean;
  error?: string | null;
}) {
  const copy = masqueradeBannerCopy(targetLabel);
  return (
    <div role="status" className="border-b border-border bg-primary/10">
      <div className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <p className="text-sm text-foreground">{copy.message}</p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onSwitchBack}
          disabled={pending}
        >
          {copy.actionLabel}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="px-3 pb-2 text-sm text-destructive sm:px-4">
          {error}
        </p>
      ) : null}
    </div>
  );
}
