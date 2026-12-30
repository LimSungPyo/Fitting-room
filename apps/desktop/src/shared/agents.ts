export const AGENT_IDS = ["claude", "codex"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export const AGENTS: Record<AgentId, { name: string; tool: string; company: string }> = {
  claude: { name: "Claude", tool: "Claude Code", company: "Anthropic" },
  codex: { name: "ChatGPT", tool: "Codex", company: "OpenAI" },
};

export interface AssistantSettings {
  /** 문장으로 찾는 모드가 켜져 있는지 */
  on: boolean;
  /** 사용자가 고른 기본 에이전트. 고르기 전에는 null */
  agent: AgentId | null;
  /** 무엇이 어디로 전송되는지 보고 켠 에이전트. 보내는 회사가 달라지므로 따로 묻는다 */
  agreed: AgentId[];
}

/** 고른 것이 설치돼 있지 않으면 설치된 다른 것을 쓴다 */
export function activeAgent(installed: AgentId[], { agent }: AssistantSettings): AgentId | null {
  return agent && installed.includes(agent) ? agent : (AGENT_IDS.find((id) => installed.includes(id)) ?? null);
}

export const isAsking = (agent: AgentId | null, { on, agreed }: AssistantSettings): agent is AgentId =>
  on && agent !== null && agreed.includes(agent);
