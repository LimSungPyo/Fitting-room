import type { StyleItem } from "@fitting-room/contract";
import { rulesOf } from "./css";
import { definitions } from "./styles";
import { traitsOf } from "./traits";

export const styles: StyleItem[] = definitions.map((style) => ({ ...style, traits: traitsOf(rulesOf(style.id)) }));

const byId = new Map(styles.map((style) => [style.id, style]));
export const getStyle = (id: string): StyleItem | undefined => byId.get(id);
