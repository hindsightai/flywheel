/** P9c: a step is one large question with its hint beneath, the way a person would ask it; the controls sit under it with no box around them. */
export function StepHeading({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col gap-2 text-center">
      <h2 className="text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground sm:text-[32px] sm:leading-[38px]">{title}</h2>
      <p className="text-[13px] leading-[19px] text-muted-foreground">{hint}</p>
    </div>
  );
}
