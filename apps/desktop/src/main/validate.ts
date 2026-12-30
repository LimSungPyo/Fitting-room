import { isAbsolute } from "node:path";
import { FULL_RADIUS, type TweakProp } from "@fitting-room/contract";
import { z } from "zod";
import { AGENT_IDS } from "../shared/agents";
import type { ApiMethod } from "../shared/ipc";

const none = z.undefined();
const dir = z.string().min(1).max(4096).refine(isAbsolute, "절대 경로가 아닙니다");
const scope = z.enum(["instance", "variant", "all"]);
const size = z.number().finite().min(0).max(20_000);

const px = z.number().int().min(0).max(200);
const color = z.string().regex(/^#[0-9a-f]{6}$/);
const tweaks = z
  .strictObject({
    paddingX: px,
    paddingY: px,
    fontSize: px.min(1),
    fontWeight: z.number().multipleOf(100).min(100).max(900),
    borderWidth: px,
    radius: z.union([px, z.literal(FULL_RADIUS)]),
    borderColor: color,
    background: color,
    color,
  } satisfies Record<TweakProp, z.ZodType>)
  .partial();

export const layoutSchema = z.strictObject({
  leftWidth: size,
  leftCollapsed: z.boolean(),
  bottomHeight: size,
  bottomCollapsed: z.boolean(),
});
export const agentSchema = z.enum(AGENT_IDS);
export const deviceSchema = z.enum(["pc", "tablet", "mobile"]);

export const inputSchemas = {
  getInitialData: none,
  openFolderDialog: none,
  openRecent: dir,
  removeRecent: dir,
  retryOpen: none,
  closeProject: none,
  setSelecting: z.boolean(),
  clearSelection: none,
  setHighlight: scope.nullable(),
  applyStyle: z.strictObject({ styleId: z.string().min(1).max(200), scope }),
  previewTweaks: tweaks.nullable(),
  adjustStyle: z.strictObject({ tweaks, scope }),
  findAgents: none,
  setAgent: agentSchema,
  setAssistant: z.strictObject({ agent: agentSchema, on: z.boolean() }),
  askStyles: z.strictObject({ agent: agentSchema, request: z.string().trim().min(1).max(300) }),
  cancelAsk: none,
  undo: none,
  redo: none,
  answerQuestion: z.string().min(1).max(4096).nullable(),
  revertRecovery: z.uuid(),
  discardRecovery: z.uuid(),
  answerClosePrompt: z.enum(["keep", "revert", "cancel"]),
  reloadTarget: none,
  setDevice: deviceSchema,
  saveLayout: layoutSchema,
  setTargetBounds: z.strictObject({ x: size, y: size, width: size, height: size }).nullable(),
  captureTarget: none,
  setTargetCovered: z.boolean(),
  focusTarget: none,
  retryShutdown: none,
  forceQuit: none,
} satisfies Record<ApiMethod, z.ZodType>;
