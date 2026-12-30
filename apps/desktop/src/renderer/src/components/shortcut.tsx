import type { CommandId } from "@shared/ipc";
import { shortcutOf } from "@/commands";

export function Shortcut({ command }: { command: CommandId }) {
  return <kbd className="font-sans text-xs opacity-70">{shortcutOf(command)}</kbd>;
}
