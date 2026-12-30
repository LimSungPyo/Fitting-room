import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/api";
import { useStore } from "@/store";
import { Button } from "./ui/button";

const OFFER_FORCE_QUIT_MS = 15_000;

export function ShutdownScreen() {
  const shutdown = useStore((state) => state.app.shutdown!);
  const failed = shutdown.status === "failed";
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), OFFER_FORCE_QUIT_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div role={failed ? "alert" : "status"} className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      {!failed && <LoaderCircle className="mb-1 size-5 animate-spin text-primary motion-reduce:animate-none" />}
      <h1 className="text-base font-semibold">{failed ? "정리하지 못했습니다" : "정리 중"}</h1>
      <p className="max-w-md text-muted-foreground">
        {shutdown.message ?? "실행 환경과 작업용 사본을 지우고 있습니다. 끝나면 앱이 꺼집니다."}
      </p>
      {(failed || slow) && (
        <>
          <div className="mt-3 flex gap-2">
            {failed && <Button onClick={() => void api.retryShutdown()}>다시 시도</Button>}
            <Button variant="outline" onClick={() => void api.forceQuit()}>
              그대로 끄기
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{failed && "잠시 뒤 앱이 저절로 꺼집니다. "}남은 것은 다음에 앱을 켤 때 정리합니다.</p>
        </>
      )}
    </div>
  );
}
