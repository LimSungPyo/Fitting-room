import { Command as CommandPrimitive } from "cmdk";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Command = CommandPrimitive;

export function CommandInput(props: ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <CommandPrimitive.Input
      className="h-10 w-full border-b bg-transparent px-3 outline-none placeholder:text-muted-foreground"
      {...props}
    />
  );
}

export function CommandList(props: ComponentProps<typeof CommandPrimitive.List>) {
  return <CommandPrimitive.List className="max-h-90 overflow-y-auto p-1" {...props} />;
}

export function CommandEmpty(props: ComponentProps<typeof CommandPrimitive.Empty>) {
  return <CommandPrimitive.Empty className="px-3 py-6 text-center text-muted-foreground" {...props} />;
}

export function CommandItem({ className, ...props }: ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      className={cn(
        "flex h-8 items-center gap-2 rounded px-2 data-[disabled=true]:opacity-45 data-[selected=true]:bg-selected",
        className,
      )}
      {...props}
    />
  );
}
