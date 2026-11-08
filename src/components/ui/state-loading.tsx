import * as React from "react";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";

export interface StateLoadingProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  fullPage?: boolean;
}

export function StateLoading({
  title = "Loading...",
  description,
  fullPage = false,
  className,
  ...props
}: StateLoadingProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center p-8",
        fullPage ? "min-h-[60vh]" : "py-12",
        className,
      )}
      {...props}
    >
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
      {title && (
        <p className="mt-3 text-sm font-medium text-foreground">{title}</p>
      )}
      {description && (
        <p className="mt-1 text-xs text-muted-foreground max-w-sm">
          {description}
        </p>
      )}
    </div>
  );
}

