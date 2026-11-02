import { cn } from "@hindsight-os/ui";
import { diffLines } from "@/lib/line-diff";

/** A body against the body before it: added lines on green, removed lines struck through. */
export function LineDiffView({ body, previous, className, testId = "line-diff" }: { body: string; previous: string; className?: string | undefined; testId?: string }) {
  return (
    <ul data-testid={testId} className={cn("font-mono text-[12px]", className)}>
      {diffLines(body, previous).map((line, index) => (
        <li
          key={`${index}-${line.text}`}
          data-change={line.change}
          className={line.change === "added" ? "bg-success/10 text-foreground" : line.change === "removed" ? "bg-destructive/10 text-muted-foreground line-through" : "text-muted-foreground"}
        >
          {line.text === "" ? " " : line.text}
        </li>
      ))}
    </ul>
  );
}
