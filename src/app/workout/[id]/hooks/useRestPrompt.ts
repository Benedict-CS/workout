import { useState, useRef } from "react";
import { currentTimeMs } from "@/lib/workout-page-helpers";

// 做組打勾完成後的快速休息倒數
// 設為某組 ID 時，RestTimerHud 會直接開始休息倒數
export function useRestPrompt() {
  const [restPromptSetId, setRestPromptSetId] = useState<string | null>(null);
  // 記錄是哪一組觸發了休息倒數：誤勾後馬上取消（或刪除該組）時，一併停止倒數
  const lastRestTriggerRef = useRef<{ setId: string; at: number } | null>(null);

  function triggerRestForSet(setId: string) {
    lastRestTriggerRef.current = { setId, at: currentTimeMs() };
    setRestPromptSetId(setId);
  }

  function cancelRestTriggeredBySet(setId: string) {
    setRestPromptSetId((cur) => (cur === setId ? null : cur));
    const last = lastRestTriggerRef.current;
    if (!last || last.setId !== setId || currentTimeMs() - last.at > 60_000) return;
    lastRestTriggerRef.current = null;
    try {
      localStorage.removeItem("workout_timer_end");
      localStorage.removeItem("workout_timer_info");
    } catch {}
    window.dispatchEvent(new Event("workout_timer_stop"));
    window.dispatchEvent(new Event("workout_timer_update"));
  }

  return { restPromptSetId, setRestPromptSetId, triggerRestForSet, cancelRestTriggeredBySet };
}
