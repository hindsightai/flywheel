import { Button, cn } from "@hindsight-os/ui";

/** One part of a stage: a small heading, 1 action on the right, and the content under them. */
export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 border-b border-border/60 px-4 py-4 last:border-b-0 @[700px]:px-[21px]">
      <div className="flex min-h-7 items-center justify-between gap-2.5">
        <h3 className="text-[11px] font-semibold uppercase leading-4 tracking-wider text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The action of a part: a quiet button at the right end of the heading row. */
export function SectionAction({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="sm" className={cn("-mr-2 h-7 gap-1.5 px-2.5 text-muted-foreground [&_svg]:size-3.5", className)} {...props} />;
}
