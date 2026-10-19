import { Label } from "@hindsight-os/ui";

/** Label, control, and one line under it: the server's or the form's error in danger, else the hint. */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string | undefined; error?: string | undefined; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      {children}
      {error ? (
        <p role="alert" className="text-[12px] leading-[17px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
