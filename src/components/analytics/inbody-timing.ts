// InBody 量測時段判定與時間格式（InBody 區塊共用）

export function getInBodyTimingInfo(timing?: string, timeStr?: string) {
  let resolved: "morning_fasting" | "before_lunch" | "after_lunch";
  if (timing === "morning_fasting" || timing === "before_lunch" || timing === "after_lunch") {
    resolved = timing;
  } else {
    let h = 12;
    let m = 0;
    if (typeof timeStr === "string" && timeStr.includes(":")) {
      const parts = timeStr.split(":");
      const parsedH = parseInt(parts[0], 10);
      const parsedM = parseInt(parts[1], 10);
      if (!isNaN(parsedH)) h = parsedH;
      if (!isNaN(parsedM)) m = parsedM;
    }
    const totalM = h * 60 + m;
    resolved = totalM < 10 * 60 ? "morning_fasting" : totalM < 13 * 60 ? "before_lunch" : "after_lunch";
  }

  // 早晨空腹 (未吃早餐)
  if (resolved === "morning_fasting") {
    return {
      timing: "morning_fasting" as const,
      fullLabel: "早晨空腹 (未吃早餐)",
      badgeLabel: "早晨空腹",
      badgeClass: "bg-purple-500/20 text-purple-300 border border-purple-500/40",
    };
  }

  // 午餐後 (已吃午餐)
  if (resolved === "after_lunch") {
    return {
      timing: "after_lunch" as const,
      fullLabel: "午餐後 (已吃午餐)",
      badgeLabel: "午餐後",
      badgeClass: "bg-blue-500/20 text-blue-300 border border-blue-500/40",
    };
  }

  // 午餐前 (僅吃早餐)
  return {
    timing: "before_lunch" as const,
    fullLabel: "午餐前 (僅吃早餐)",
    badgeLabel: "午餐前",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40",
  };
}

export function normalizeTimeInput(raw: string): string | null {
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
