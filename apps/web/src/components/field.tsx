import { Label } from "@hindsight-os/ui";

/** Label, control, and one line under it: the server's or the form's error in danger, else the hint. The line is `${id}-message` for aria-describedby. */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string | undefined; error?: string | undefined; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-message`} role="alert" className="text-[12px] leading-[17px] text-danger-text">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-message`} className="text-[12px] leading-[17px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Spread onto the control inside a Field: it is described by the message line when one renders, and marked invalid while there is an error. */
export function fieldControlProps(id: string, { error, hint }: { error?: string | undefined; hint?: string | undefined }) {
  return { "aria-describedby": error || hint ? `${id}-message` : undefined, "aria-invalid": error ? true : undefined };
}
