import { Separator } from "react-resizable-panels";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export { Group as ResizableGroup, Panel as ResizablePanel, usePanelRef } from "react-resizable-panels";

export function ResizableHandle({ className, ...props }: ComponentProps<typeof Separator>) {
  return (
    <Separator
      className={cn(
        "relative shrink-0 bg-border transition-colors outline-none hover:bg-primary focus-visible:bg-primary data-[separator=active]:bg-primary aria-[orientation=horizontal]:h-px aria-[orientation=vertical]:w-px",
        className,
      )}
      {...props}
    />
  );
}
