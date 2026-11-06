import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

// Kit rule: always 28x28, rounded-xl. `primary` (gradient) is reserved for the identity slot.
const iconButtonVariants = cva(
  "inline-flex size-7 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 cursor-pointer",
  {
    variants: {
      variant: {
        ghost: "text-muted-foreground hover:bg-accent hover:text-accent-foreground data-[active=true]:bg-accent data-[active=true]:text-foreground",
        outline: "border border-border bg-card text-foreground hover:bg-accent",
        primary: "bg-primary-gradient text-fg-on-accent shadow-sm hover:opacity-90",
      },
    },
    defaultVariants: { variant: "ghost" },
  },
);

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof iconButtonVariants> {
  /** Required: icon-only buttons need an accessible name. */
  "aria-label": string;
  active?: boolean;
  /** Render the child (a Link) as the button. */
  asChild?: boolean;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, variant, active = false, type = "button", asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp ref={ref} {...(asChild ? {} : { type })} data-active={active} className={cn(iconButtonVariants({ variant }), className)} {...props} />;
  },
);
IconButton.displayName = "IconButton";

export { iconButtonVariants };
