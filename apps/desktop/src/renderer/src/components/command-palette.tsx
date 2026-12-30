import { commands, keysLabel } from "@/commands";
import { setPaletteOpen, useStore } from "@/store";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export function CommandPalette() {
  const open = useStore((state) => state.paletteOpen);
  const platform = useStore((state) => state.platform);
  return (
    <Dialog open={open} onOpenChange={(next) => void setPaletteOpen(next)}>
      <DialogContent>
        <DialogTitle className="sr-only">명령 팔레트</DialogTitle>
        <DialogDescription className="sr-only">실행할 명령을 찾아 Enter를 누르세요.</DialogDescription>
        <Command loop label="명령 팔레트">
          <CommandInput placeholder="명령 찾기" />
          <CommandList>
            <CommandEmpty>맞는 명령이 없습니다.</CommandEmpty>
            {commands
              .filter((command) => command.id !== "palette")
              .map((command) => (
                <CommandItem
                  key={command.id}
                  value={command.label}
                  disabled={!command.enabled()}
                  onSelect={() => void setPaletteOpen(false).then(command.run)}
                >
                  {command.label}
                  {command.keys && (
                    <kbd className="ml-auto font-sans text-xs text-muted-foreground">
                      {keysLabel(command.keys, platform)}
                    </kbd>
                  )}
                </CommandItem>
              ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
