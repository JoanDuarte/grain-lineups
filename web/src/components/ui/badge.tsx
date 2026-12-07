import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Status badges of the design system: outlined in the status colour, with a dot.
const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-current px-2 py-0.5 text-xs font-medium before:size-1.5 before:rounded-full before:bg-current before:content-['']",
  {
    variants: {
      variant: {
        sailed: "text-status-sailed", arrived: "text-status-arrived", new: "text-status-new", eta: "text-status-eta",
        tonnage: "text-status-tonnage", dropped: "text-destructive", typo: "text-status-typo", neutral: "text-muted-foreground",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
