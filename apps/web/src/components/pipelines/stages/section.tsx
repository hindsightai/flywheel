import { Button, cn } from "@hindsight-os/ui";

/** One part of a stage: a small heading, 1 action, and the content under them. The action is under the heading below 700 pixels, and on the right from there. */
export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 border-b border-border/60 px-4 py-4 last:border-b-0 @[700px]:px-[21px]">
      <div className="flex flex-col items-start gap-1 @[700px]:min-h-7 @[700px]:flex-row @[700px]:items-center @[700px]:justify-between @[700px]:gap-2.5">
        <h3 className="text-[11px] font-semibold uppercase leading-4 tracking-wider text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The action of a part: a quiet button beside the heading. */
export function SectionAction({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="sm" className={cn("-ml-2.5 h-7 gap-1.5 px-2.5 text-muted-foreground @[700px]:-mr-2 @[700px]:ml-0 [&_svg]:size-3.5", className)} {...props} />;
}
