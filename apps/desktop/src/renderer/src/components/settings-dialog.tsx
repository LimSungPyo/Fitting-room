import { AGENT_IDS, AGENTS, activeAgent } from "@shared/agents";
import type { AgentId } from "@shared/agents";
import { X } from "lucide-react";
import { useEffect } from "react";
import { api } from "@/api";
import { loadAgents, showOverlay, useStore } from "@/store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";

export function SettingsDialog() {
  const open = useStore((state) => state.overlay === "settings");
  const installed = useStore((state) => state.agents);
  const settings = useStore((state) => state.app.settings.assistant);
  // 앱을 켜 둔 채 새로 설치했을 수 있다
  useEffect(() => {
    if (open) void loadAgents();
  }, [open]);

  const choose = (agent: AgentId) => {
    // 보내는 곳이 달라지므로, 켜 둔 채 바꿨어도 처음 쓰는 에이전트면 다시 알린다
    const explaining = settings.on && !settings.agreed.includes(agent);
    useStore.setState(({ filter }) => ({ ask: null, explaining, filter: explaining ? { ...filter, text: "" } : filter }));
    void api.setAgent(agent);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => void showOverlay(next ? "settings" : null)}>
      <DialogContent className="w-[440px] p-4">
        <div className="flex items-center justify-between">
          <DialogTitle className="font-semibold">설정</DialogTitle>
          <Button variant="ghost" size="icon" aria-label="설정 닫기" onClick={() => void showOverlay(null)}>
            <X />
          </Button>
        </div>
        <h3 id="default-agent" className="mt-3 font-medium">
          기본 에이전트
        </h3>
        <DialogDescription className="mt-1 text-xs text-muted-foreground">
          스타일을 문장으로 찾을 때 씁니다. 이 PC에 설치된 도구를 내 계정 그대로 실행하고, 앱은 로그인 정보를 읽지 않습니다.
        </DialogDescription>
        <RadioGroup
          aria-labelledby="default-agent"
          className="mt-3 space-y-1"
          value={activeAgent(installed, settings) ?? ""}
          onValueChange={(next) => choose(next as AgentId)}
        >
          {AGENT_IDS.map((id) => {
            const { name, tool } = AGENTS[id];
            const ready = installed.includes(id);
            return (
              <div key={id} className="flex items-start gap-2 py-1">
                <RadioGroupItem id={`agent-${id}`} value={id} disabled={!ready} aria-describedby={`agent-${id}-state`} className="mt-0.5" />
                <div>
                  <label htmlFor={`agent-${id}`} className={ready ? undefined : "text-muted-foreground"}>
                    {name}
                  </label>
                  <p id={`agent-${id}-state`} className="text-xs text-muted-foreground">
                    {ready ? `${tool} 설치됨` : `${tool}를 설치하고 로그인하면 고를 수 있습니다.`}
                  </p>
                </div>
              </div>
            );
          })}
        </RadioGroup>
      </DialogContent>
    </Dialog>
  );
}
