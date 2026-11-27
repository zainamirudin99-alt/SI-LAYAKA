import * as React from "react";
import { cn } from "@/lib/utils";

export interface MechaPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  elevated?: boolean;
}

export function MechaPanel({
  className,
  elevated = false,
  children,
  ...props
}: MechaPanelProps) {
  return (
    <div
      className={cn(
        "mecha-ui-scope",
        className
      )}
      {...props}
    >
      <div
        className={cn(
          "mecha-frame rounded-lg p-6 transition-shadow",
          elevated && "shadow-md"
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function MechaActionButton({
  className,
  tone = "primary",
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "primary" | "secondary" | "danger" | "ghost";
}) {
  const toneStyles: Record<string, string> = {
    primary: "bg-primary text-primary-foreground hover:opacity-90",
    secondary: "bg-secondary text-secondary-foreground hover:opacity-90",
    danger: "bg-destructive text-destructive-foreground hover:opacity-90",
    ghost: "bg-transparent text-foreground hover:bg-muted",
  };

  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45",
        toneStyles[tone],
        className
      )}
      {...props}
    />
  );
}
