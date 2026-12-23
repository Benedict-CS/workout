import type { WorkoutSession, SetItem, Exercise, BigThreeRecord } from "./types";
import { withoutTimingMarks } from "./set-timing";
import {
  cleanSessionTitle,
  compareSessionsChronological,
  computeMonthlyIndices,
  countSessionsByMuscle,
  getExerciseDisplayName,
  groupSetsIntoExerciseBlocks,
  isWarmupOrActivationSet,
  normalizeSessionSets,
  normalizeSetBodyText,
  sanitizeSetNotes,
} from "./workout-utils";

function formatSubFields(s: SetItem): string {
  return (s.sub_fields || [])
    .map((sf) => {
      if (sf.mode === "休") {
        // ⭐ 統一格式：若加強休組重量同主組重量或為 0/未填，重量無須重複出現，簡化為 "+ 休 + 5"
        if (sf.weight_kg !== undefined && sf.weight_kg > 0 && sf.weight_kg !== s.weight_kg) {
          return ` + 休 + ${sf.weight_kg}Kg x${sf.reps}`;
        }
        return ` + 休 + ${sf.reps}`;
      }
      if (sf.mode === "補") return ` + 補${sf.reps}`;
      if (sf.mode === "遞減") return ` + ${sf.weight_kg || 0}Kg x${sf.reps} (遞減組)`;
      return ` + ${sf.mode}${sf.weight_kg ? ` ${sf.weight_kg}Kg` : ""} x${sf.reps}`;
    })
    .join("");
}

/** 場次備註引用區塊；多行備註每行都要有 ">"，否則後續行會跑出引用區塊，匯入時還會被當成組數 */
function pushSessionNotes(lines: string[], notes?: string): void {
  const text = notes?.trim();
  if (!text) return;
  lines.push(`> 📝 備註：${text.split(/\r?\n/).join("\n> ")}`);
  lines.push("");
}

/**
 * 將單次訓練 Session 格式化為使用者的標準 Markdown 結構
 * 格式範例：
 * <details>
 * <summary><b>10/11 (胸) - 交大健身房 - 第 6 次</b></summary>
 * - 啞鈴上斜臥推 (單邊重量)：
 *   - set 1: 25Kg x10
 *   - set 2: 22.5Kg x9
 * - 槓鈴臥推：
 *   - 20Kg x10 熱身
 *   - set 1: 60Kg x8
 * </details>
 */
export function formatSessionToMarkdown(
  session: WorkoutSession,
  sets: SetItem[],
  exercises: Exercise[],
  monthlyIndex?: number
): string {
  const exMap = new Map<string, Exercise>();
  for (const ex of exercises) {
    exMap.set(ex.id, ex);
  }

  // 整理標題 (含場地與次數)
  let summaryTitle = cleanSessionTitle(
    session.display_title,
    session.target_muscle,
    monthlyIndex ?? session.monthly_index
  );
  // 如果 display_title 沒帶場地但 session.location 有值，補上場地
  if (session.location && !summaryTitle.includes(session.location)) {
    const parts = summaryTitle.split(" - ");
    if (parts.length >= 2) {
      summaryTitle = `${parts[0]} - ${session.location} - ${parts.slice(1).join(" - ")}`;
    } else {
      summaryTitle = `${summaryTitle} - ${session.location}`;
    }
  }

  // 如果是游泳或有氧紀錄，依個人筆記格式輸出簡潔的活動項目 (如: - 下午游泳 / - 操場跑步)
  if (session.target_muscle.includes("游泳") || session.target_muscle.includes("有氧")) {
    const fallbackLabel = session.target_muscle.includes("游泳") ? "游泳" : "有氧";
    const lines: string[] = [];
    lines.push("<details>");
    lines.push(`<summary><b>${summaryTitle}</b></summary>`);
    lines.push(""); // 必須有空行，以符合 HackMD 與標準 CommonMark 解析清單
    pushSessionNotes(lines, session.notes);
    if (sets.length === 0) {
      lines.push(`- ${fallbackLabel}`);
    } else {
      for (const s of sets) {
        let text = s.notes || s.raw_text?.replace(/^-+\s*/, "") || fallbackLabel;
        if (text.startsWith("set ")) {
          text = s.notes || fallbackLabel;
        }
        lines.push(`- ${text}`);
      }
    }
    lines.push("");
    lines.push("</details>");
    return lines.join("\n");
  }

  // 依 set_order 順序將連續同動作群組為段落（支援同一動作於訓練不同時段多次出現，並維持背部寬/窄握相容正規化）
  const sortedInputSets = normalizeSessionSets(sets, session.target_muscle, session.display_title);
  const groupedSets: { exercise: Exercise | undefined; sets: SetItem[] }[] =
    groupSetsIntoExerciseBlocks(sortedInputSets).map((block) => {
      const ex = exMap.get(block.exercise_id) || {
        id: block.exercise_id,
        name: getExerciseDisplayName(block.exercise_id, exMap),
        muscle_group: "背",
        weight_type: "machine_single",
        created_at: "",
        updated_at: "",
        sync_status: "synced",
      };
      return { exercise: ex, sets: block.sets };
    });

  const lines: string[] = [];
  lines.push("<details>");
  lines.push(`<summary><b>${summaryTitle}</b></summary>`);
  lines.push(""); // 必須有空行，以讓 HackMD 正常識別內層 Markdown 清單語法

  pushSessionNotes(lines, session.notes);

  for (const group of groupedSets) {
    const exName = group.exercise?.name || "自訂動作";
    let exSuffix = "";
    if (group.exercise?.weight_type === "dumbbell_single") {
      exSuffix = " (單邊重量)";
    } else if (group.exercise?.weight_type === "assisted_inverse") {
      exSuffix = " (重量越重越容易)";
    }

    lines.push(`- ${exName}${exSuffix}：`);

    let formalSetCount = 0;
    for (const s of group.sets) {
      let setLabel = "";
      let note = "";

      const raw = s.raw_text || "";
      const notes = sanitizeSetNotes(s.notes) || "";
      const isWarmup = isWarmupOrActivationSet(s);

      if (isWarmup) {
        setLabel = "";
        if (!raw.includes("熱身") && !raw.includes("激發") && !raw.includes("試重") && !notes.includes("熱身")) {
          note = " 熱身";
        }
      } else {
        formalSetCount += 1;
        setLabel = `set ${formalSetCount}: `;
      }

      if (s.is_failure && !notes.includes("力竭")) {
        note += " 完全力竭";
      }
      if (s.set_type === "drop" && (!s.sub_fields || s.sub_fields.length === 0) && !notes.includes("遞減組")) {
        note += " (遞減組)";
      }
      const cleanFeedback = withoutTimingMarks((s.feedback || "").replace(/\|?(?:completed|not_done)/g, "")).trim();
      if (cleanFeedback || notes) {
        const extra = cleanFeedback || notes;
        if (extra && !note.includes(extra)) {
          note += ` (${extra})`;
        }
      }

      const subText = formatSubFields(s);

      // 乾淨移除 raw_text 殘留的舊 set \d+: 字樣並統一新舊格式 (如 "+ 休2" -> "+ 休 + 2", "+ (遞減組) 17.5Kg x3" -> "+ 17.5Kg x3 (遞減組)")
      const isBodyweight = group.exercise?.weight_type === "bodyweight" || exName.includes("自重");

      if (s.raw_text && !s.sub_fields?.length) {
        const cleanBody = normalizeSetBodyText(s.raw_text, isBodyweight);
        // 標記為熱身但文字沒寫的舊資料補上「熱身」，避免重新匯入後變成正式組
        const warmupMark = isWarmup && !/熱身|激發|試重|測試/.test(cleanBody) ? " 熱身" : "";
        lines.push(`  - ${setLabel}${cleanBody}${warmupMark}`);
      } else {
        const weightPart = isBodyweight && s.weight_kg === 0 ? "自身體重" : `${s.weight_kg}Kg`;
        lines.push(`  - ${setLabel}${weightPart} x${s.reps}${subText}${note}`);
      }
    }
  }

  lines.push("");
  lines.push("</details>");
  return lines.join("\n");
}

/**
 * 將單次訓練 Session 格式化為適合通訊軟體 (LINE/微信/IG/簡訊) 傳送的簡潔純文字
 */
export function formatSessionToPlainText(
  session: WorkoutSession,
  sets: SetItem[],
  exercises: Exercise[],
  monthlyIndex?: number
): string {
  const exMap = new Map<string, Exercise>();
  for (const ex of exercises) {
    exMap.set(ex.id, ex);
  }

  const title = cleanSessionTitle(
    session.display_title,
    session.target_muscle,
    monthlyIndex ?? session.monthly_index
  );
  const lines: string[] = [];
  lines.push(`💪 ${title}`);
  if (session.location) lines.push(`📍 地點：${session.location}`);
  if (session.notes?.trim()) lines.push(`📝 備註：${session.notes.trim()}`);
  lines.push("");

  if (session.target_muscle.includes("游泳") || session.target_muscle.includes("有氧")) {
    const fallbackLabel = session.target_muscle.includes("游泳") ? "游泳" : "有氧";
    if (sets.length === 0) {
      lines.push(`• ${fallbackLabel}訓練`);
    } else {
      for (const s of sets) {
        const text = s.notes || s.raw_text?.replace(/^-+\s*/, "") || fallbackLabel;
        lines.push(`• ${text}`);
      }
    }
    return lines.join("\n");
  }

  const sortedSets = normalizeSessionSets(sets, session.target_muscle, session.display_title);
  const blocks = groupSetsIntoExerciseBlocks(sortedSets);

  for (const block of blocks) {
    const exName = getExerciseDisplayName(block.exercise_id, exMap);
    const exSets = block.sets;

    const setSummaries: string[] = [];
    const exObj = exMap.get(block.exercise_id);
    const isBw = exObj?.weight_type === "bodyweight" || exName.includes("自重");
    for (const s of exSets) {
      const cleanBody = s.raw_text
        ? normalizeSetBodyText(s.raw_text, isBw)
        : s.weight_kg > 0
        ? `${s.weight_kg}Kg x${s.reps}${formatSubFields(s)}`
        : `${s.reps}下${formatSubFields(s)}`;
      setSummaries.push(cleanBody);
    }

    lines.push(`• ${exName}:`);
    lines.push(`  ${setSummaries.join(" | ")}`);
  }

  return lines.join("\n");
}

/**
 * 匯出全庫所有訓練紀錄為一份完整的 Markdown 日誌 (與 Text document.md 100% 格式相符)
 */
export function exportAllSessionsToMarkdown(
  sessions: WorkoutSession[],
  allSets: SetItem[],
  exercises: Exercise[],
  bigThree: BigThreeRecord | null
): string {
  const lines: string[] = [];

  lines.push("# 訓練日誌");
  lines.push("");
  lines.push("## 📊 基本三項數據紀錄");
  lines.push("");
  lines.push(`* **硬舉**：${bigThree?.deadlift_kg ?? 90}Kg （${bigThree?.deadlift_ratio ?? 1.42}倍）`);
  lines.push(`* **深蹲**：${bigThree?.squat_kg ?? 90}Kg （${bigThree?.squat_ratio ?? 1.42}倍）`);
  lines.push(`* **臥推**：${bigThree?.bench_press_kg ?? 60}Kg （${bigThree?.bench_ratio ?? 0.94}倍）`);
  lines.push(`* **三項總和**：${bigThree?.total_kg ?? 240}Kg`);
  lines.push("");
  lines.push("---");
  lines.push("");

  // 按月份群組排序 (最新月或遞增)
  const monthlyIndicesMap = computeMonthlyIndices(sessions);
  const monthMap = new Map<string, WorkoutSession[]>();
  // 按照日期正序排列（與歷史筆記月份流向一致）
  // 同一天多場時依建立時間排序，並排除已刪除場次
  const sortedSessions = sessions.filter((s) => !s.deleted_at).sort(compareSessionsChronological);

  for (const s of sortedSessions) {
    const mk = s.month_key || s.date.slice(0, 7); // e.g. "2026-06"
    if (!monthMap.has(mk)) monthMap.set(mk, []);
    monthMap.get(mk)!.push(s);
  }

  // 紀錄跨年時月份標題帶上年份，匯入時才不必猜測是哪一年
  const spansYears = new Set(Array.from(monthMap.keys(), (mk) => mk.slice(0, 4))).size > 1;

  for (const [mk, mSessions] of monthMap.entries()) {
    const yearPrefix = spansYears ? `${mk.slice(0, 4)} 年 ` : "";
    const monthNum = parseInt(mk.split("-")[1], 10);

    // 統計當月部位次數
    const mCounts = countSessionsByMuscle(mSessions);
    const countsDesc = [];
    if (mCounts["胸"] > 0) countsDesc.push(`胸: ${mCounts["胸"]}`);
    if (mCounts["背"] > 0) countsDesc.push(`背: ${mCounts["背"]}`);
    if (mCounts["腿"] > 0) countsDesc.push(`腿: ${mCounts["腿"]}`);
    if (mCounts["肩"] > 0) countsDesc.push(`肩: ${mCounts["肩"]}`);
    if (mCounts["手臂"] > 0) countsDesc.push(`手臂: ${mCounts["手臂"]}`);
    if (mCounts["核心"] > 0) countsDesc.push(`核心: ${mCounts["核心"]}`);
    if (mCounts["游泳"] > 0) countsDesc.push(`游泳: ${mCounts["游泳"]}`);
    if (mCounts["有氧"] > 0) countsDesc.push(`有氧: ${mCounts["有氧"]}`);

    lines.push(`# ${yearPrefix}${monthNum} 月份 (${countsDesc.join(", ")})`);
    lines.push("");

    for (const s of mSessions) {
      const sessSets = allSets
        // 進行中草稿裡尚未打勾的計劃組不是實際訓練紀錄，不匯出
        .filter(
          (setItem) =>
            setItem.session_id === s.id && !setItem.deleted_at && setItem.is_completed !== false
        )
        .sort((a, b) => a.set_order - b.set_order);

      const snippet = formatSessionToMarkdown(
        s,
        sessSets,
        exercises,
        monthlyIndicesMap.get(s.id) ?? s.monthly_index
      );
      lines.push(snippet);
    }

    lines.push("");
  }

  return lines.join("\n");
}
