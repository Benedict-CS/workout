import type {
  BigThreeRecord,
  Exercise,
  MuscleGroup,
  SetItem,
  SetType,
  WeightType,
  WorkoutSession,
} from "../types";

export interface ParsedWorkoutData {
  bigThree: BigThreeRecord | null;
  sessions: WorkoutSession[];
  exercises: Exercise[];
  sets: SetItem[];
  /** 組數 id → 日誌中寫的動作原名；匯入時若與雲端動作同名可精準對應，不必經過下方的近似歸類 */
  sourceExerciseNames?: Record<string, string>;
}

export const CANONICAL_EXERCISES: Record<string, { id: string; muscle: MuscleGroup; type: WeightType }> = {
  // 胸
  "槓鈴臥推": { id: "ex-bench", muscle: "胸", type: "barbell_total" },
  "上斜槓鈴臥推": { id: "ex-incline-bench", muscle: "胸", type: "barbell_total" },
  "下斜槓鈴臥推": { id: "ex-decline-bench", muscle: "胸", type: "barbell_total" },
  "史密斯槓鈴臥推": { id: "ex-smith-bench", muscle: "胸", type: "barbell_total" },
  "啞鈴平臥推": { id: "ex-db-bench", muscle: "胸", type: "dumbbell_single" },
  "啞鈴上斜臥推": { id: "ex-db-incline-bench", muscle: "胸", type: "dumbbell_single" },
  "蝴蝶機夾胸": { id: "ex-pec-fly", muscle: "胸", type: "machine_stack" },
  "胸部推舉機": { id: "ex-chest-press-machine", muscle: "胸", type: "machine_stack" },
  "坐姿胸推機器": { id: "ex-chest-press-seated", muscle: "胸", type: "machine_stack" },
  "上斜機器臥推": { id: "ex-incline-machine-bench", muscle: "胸", type: "machine_single" },
  "三頭下壓機 寬 (主攻下胸)": { id: "ex-dip-pushdown-machine", muscle: "胸", type: "machine_stack" },
  "繩索三頭下壓": { id: "ex-rope-tricep", muscle: "胸", type: "machine_stack" },
  "繩索夾胸": { id: "ex-cable-crossover", muscle: "胸", type: "machine_stack" },
  "輔助雙槓臂屈伸機": { id: "ex-assisted-dip", muscle: "胸", type: "assisted_inverse" },

  // 腿
  "槓鈴深蹲": { id: "ex-squat", muscle: "腿", type: "barbell_total" },
  "大腿推蹬機": { id: "ex-leg-press", muscle: "腿", type: "machine_stack" },
  "臥式腿部彎舉機": { id: "ex-leg-curl", muscle: "腿", type: "machine_stack" },
  "保加利亞分腿蹲": { id: "ex-bulgarian-squat", muscle: "腿", type: "dumbbell_single" },
  "腿部伸張機": { id: "ex-leg-extension", muscle: "腿", type: "machine_stack" },
  "哈克深蹲": { id: "ex-hack-squat", muscle: "腿", type: "machine_single" },

  // 背
  "槓鈴硬舉": { id: "ex-deadlift", muscle: "背", type: "barbell_total" },
  "六角槓硬舉": { id: "ex-trap-bar-deadlift", muscle: "背", type: "barbell_total" },
  "自重引體向上": { id: "ex-pullup", muscle: "背", type: "bodyweight" },
  "輔助引體向上": { id: "ex-assisted-pullup", muscle: "背", type: "assisted_inverse" },
  "雙軌滑輪下拉": { id: "ex-lat-pulldown", muscle: "背", type: "machine_stack" },
  "高拉背部划船機": { id: "ex-high-row", muscle: "背", type: "machine_single" },
  "高位反手下拉": { id: "ex-underhand-pulldown", muscle: "背", type: "machine_single" },
  "坐姿划船機 (寬握)": { id: "ex-seated-row-wide", muscle: "背", type: "machine_single" },
  "坐姿划船機 (窄握)": { id: "ex-seated-row-close", muscle: "背", type: "machine_single" },
  "坐式背部划船機": { id: "ex-seated-cable-row", muscle: "背", type: "machine_stack" },
  "槓鈴划船": { id: "ex-barbell-row", muscle: "背", type: "barbell_total" },
  "單手啞鈴划船": { id: "ex-db-single-row", muscle: "背", type: "dumbbell_single" },
  "啞鈴槌式彎舉": { id: "ex-db-hammer-curl", muscle: "背", type: "dumbbell_single" },
  "上斜啞鈴彎舉": { id: "ex-incline-db-curl", muscle: "背", type: "dumbbell_single" },

  // 肩
  "啞鈴側平舉": { id: "ex-db-lateral-raise", muscle: "肩", type: "dumbbell_single" },
  "啞鈴肩推": { id: "ex-db-shoulder-press", muscle: "肩", type: "dumbbell_single" },
  "單臂滑輪側平舉": { id: "ex-cable-lateral-raise", muscle: "肩", type: "machine_stack" },
  "繩索面拉": { id: "ex-cable-face-pull", muscle: "肩", type: "machine_stack" },
  "反向蝴蝶機 (後三角)": { id: "ex-reverse-pec-fly", muscle: "肩", type: "machine_stack" },

  // 游泳 / 有氧
  "游泳": { id: "ex-swim", muscle: "游泳", type: "bodyweight" },
  "有氧運動": { id: "ex-cardio", muscle: "有氧", type: "bodyweight" },
};

/** 匯出時附加在動作名稱後的重量說明，不屬於動作名稱 */
const WEIGHT_SUFFIX_RE = /\s*[(（](?:單邊重量|重量越重越容易)[)）]\s*$/;

function mapExerciseName(rawName: string): string {
  const exact = rawName.replace(/^-\s*/, "").split(/[：:]/)[0].replace(WEIGHT_SUFFIX_RE, "").trim();
  if (CANONICAL_EXERCISES[exact]) return exact;

  const isWide = rawName.includes("寬握") || rawName.includes("寬距") || (rawName.includes("坐姿划船") && rawName.includes("寬"));
  const isClose = rawName.includes("窄握") || rawName.includes("窄距") || (rawName.includes("坐姿划船") && rawName.includes("窄"));

  let clean = rawName.replace(/^-\s*/, "").split(/[：:]/)[0].trim();
  clean = clean.replace(/\(.*?\)/g, "").replace(/（.*?）/g, "").trim();

  if (clean.includes("槓鈴臥推") || clean.includes("平胸臥推")) {
    if (clean.includes("上斜")) return "上斜槓鈴臥推";
    if (clean.includes("下斜")) return "下斜槓鈴臥推";
    if (clean.includes("史密斯")) return "史密斯槓鈴臥推";
    return "槓鈴臥推";
  }

  if (clean.includes("啞鈴") && (clean.includes("臥推") || clean.includes("平推"))) {
    if (clean.includes("上斜")) return "啞鈴上斜臥推";
    return "啞鈴平臥推";
  }

  if (clean.includes("蝴蝶機") || clean.includes("反向蝴蝶機")) {
    if (clean.includes("後三角") || clean.includes("反向")) return "反向蝴蝶機 (後三角)";
    return "蝴蝶機夾胸";
  }

  if (clean.includes("引體")) {
    if (clean.includes("輔助")) return "輔助引體向上";
    return "自重引體向上";
  }

  if (clean.includes("胸推")) {
    if (clean.includes("推舉機")) return "胸部推舉機";
    return "坐姿胸推機器";
  }

  if (clean.includes("雙槓")) return "輔助雙槓臂屈伸機";

  if (clean.includes("深蹲")) {
    if (clean.includes("哈克")) return "哈克深蹲";
    if (clean.includes("分腿")) return "保加利亞分腿蹲";
    // 與三項 PR 判定口徑一致：這些變體不是槓鈴深蹲，歸進去會汙染 PR
    if (/史密斯|啞鈴|高腳杯|機/.test(clean)) return clean;
    return "槓鈴深蹲";
  }

  if (clean.includes("硬舉")) {
    if (clean.includes("六角")) return "六角槓硬舉";
    if (/羅馬尼亞|直腿|啞鈴|史密斯/.test(clean)) return clean;
    return "槓鈴硬舉";
  }

  if (clean.includes("腿推") || clean.includes("推蹬")) return "大腿推蹬機";
  if (clean.includes("腿伸展") || clean.includes("前踢") || clean.includes("伸張")) return "腿部伸張機";

  if (clean.includes("彎舉")) {
    if (clean.includes("腿")) return "臥式腿部彎舉機";
    if (clean.includes("槌式")) return "啞鈴槌式彎舉";
    if (clean.includes("上斜")) return "上斜啞鈴彎舉";
  }

  if (clean.includes("高位反手") || clean.includes("反手下拉")) return "高位反手下拉";
  if (clean.includes("高拉背部")) return "高拉背部划船機";
  if (clean.includes("雙軌滑輪") || clean.includes("滑輪下拉")) return "雙軌滑輪下拉";
  if (clean.includes("坐式背部划船")) return "坐式背部划船機";
  if (clean.includes("坐姿划船")) {
    if (isClose) return "坐姿划船機 (窄握)";
    if (isWide) return "坐姿划船機 (寬握)";
    return "坐姿划船機 (寬握)";
  }
  if (clean.includes("槓鈴划船")) return "槓鈴划船";
  if (clean.includes("啞鈴划船")) return "單手啞鈴划船";

  if (clean.includes("肩推")) return "啞鈴肩推";
  if (clean.includes("側平舉") || clean.includes("側揚")) {
    if (clean.includes("啞鈴")) return "啞鈴側平舉";
    return "單臂滑輪側平舉";
  }
  if (clean.includes("面拉")) return "繩索面拉";

  if (clean.includes("三頭下壓")) {
    if (clean.includes("寬") || clean.includes("下胸") || clean.includes("機")) return "三頭下壓機 寬 (主攻下胸)";
    return "繩索三頭下壓";
  }

  if (clean.includes("繩索夾胸")) return "繩索夾胸";
  if (clean.includes("上斜機器")) return "上斜機器臥推";
  if (clean.includes("游泳")) return "游泳";
  if (clean.includes("有氧")) return "有氧運動";

  return clean;
}

const SUMMARY_DATE_RE = /<summary><b>(\d{1,2})\/(\d{1,2})\s*\((.*?)\)(.*?)<\/b><\/summary>/;
const MONTH_HEADER_RE = /^#\s*(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月份/;

/**
 * 日誌的月份標題與 summary 只有「月/日」沒有年份：
 * - 標題若寫成「# 2026 年 12 月份」直接採用該年份
 * - 否則依月份由大變小（如 12 月 → 1 月）判斷跨年
 * - 未指定 defaultYear 時，以「最後一筆日期不晚於今天」推算起始年份，避免隔年匯入時整份日誌被當成今年
 */
function inferStartYear(lines: string[], now: Date): number {
  let wraps = 0;
  let lastMonth: number | null = null;
  let lastDay = 1;
  for (const raw of lines) {
    const line = raw.trim();
    const header = line.match(MONTH_HEADER_RE);
    if (header?.[1]) {
      // 標題本身就跨年（前面是 12 月、這裡是隔年 1 月）時，要先計入這次跨年
      if (lastMonth !== null && parseInt(header[2], 10) < lastMonth - 6) wraps++;
      return parseInt(header[1], 10) - wraps;
    }
    const sm = line.match(SUMMARY_DATE_RE);
    if (!sm) continue;
    const m = parseInt(sm[1], 10);
    if (lastMonth !== null && m < lastMonth - 6) wraps++;
    lastMonth = m;
    lastDay = parseInt(sm[2], 10);
  }
  if (lastMonth === null) return now.getFullYear();
  let endYear = now.getFullYear();
  const lastKey = lastMonth * 100 + lastDay;
  const todayKey = (now.getMonth() + 1) * 100 + now.getDate();
  if (lastKey > todayKey) endYear -= 1;
  return endYear - wraps;
}

export function parseWorkoutMarkdown(
  markdown: string,
  defaultYear?: number,
  now: Date = new Date()
): ParsedWorkoutData {
  const lines = markdown.split(/\r?\n/);

  let bigThree: BigThreeRecord | null = null;
  const sessions: WorkoutSession[] = [];
  const exerciseMap = new Map<string, Exercise>();
  const sets: SetItem[] = [];

  // 初始化標準動作字典
  for (const [name, def] of Object.entries(CANONICAL_EXERCISES)) {
    exerciseMap.set(name, {
      id: def.id,
      name: name,
      muscle_group: def.muscle,
      weight_type: def.type,
      created_at: "2026-06-01T00:00:00.000Z",
      updated_at: "2026-11-14T00:00:00.000Z",
      sync_status: "synced",
    });
  }

  let currentYear = defaultYear ?? inferStartYear(lines, now);
  let lastSessionMonth: number | null = null;
  let currentSession: WorkoutSession | null = null;
  let currentExercise: Exercise | null = null;
  let currentSessionSetOrder = 0;
  const sessionCountByDate: Record<string, number> = {};
  const usedSessionIds = new Set<string>();
  const sourceExerciseNames: Record<string, string> = {};
  let currentSourceName = "";
  let readingNotes = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) continue;

    // 場次備註引用區塊（> 📝 備註：...，可多行）
    if (line.startsWith(">")) {
      const noteStart = line.match(/^>\s*📝\s*備註[：:]\s*(.*)$/u);
      if (currentSession && noteStart) {
        currentSession.notes = noteStart[1].trim();
        readingNotes = true;
        continue;
      }
      if (currentSession && readingNotes) {
        currentSession.notes = `${currentSession.notes}\n${line.replace(/^>\s?/, "")}`.trim();
        continue;
      }
    }
    readingNotes = false;

    // 1. 三項數據解析
    if (line.includes("**硬舉**") && line.includes("Kg")) {
      const match = line.match(/(\d+(?:\.\d+)?)\s*Kg/i);
      const ratioMatch = line.match(/（?(\d+(?:\.\d+)?)倍）?/);
      if (match) {
        if (!bigThree) {
          bigThree = {
            id: "big-three-latest",
            bench_press_kg: 60,
            squat_kg: 90,
            deadlift_kg: 90,
            total_kg: 240,
            updated_at: new Date().toISOString(),
            sync_status: "synced",
          };
        }
        bigThree.deadlift_kg = parseFloat(match[1]);
        if (ratioMatch) bigThree.deadlift_ratio = parseFloat(ratioMatch[1]);
      }
    }
    if (line.includes("**深蹲**") && line.includes("Kg")) {
      const match = line.match(/(\d+(?:\.\d+)?)\s*Kg/i);
      const ratioMatch = line.match(/（?(\d+(?:\.\d+)?)倍）?/);
      if (match && bigThree) {
        bigThree.squat_kg = parseFloat(match[1]);
        if (ratioMatch) bigThree.squat_ratio = parseFloat(ratioMatch[1]);
      }
    }
    if (line.includes("**臥推**") && line.includes("Kg")) {
      const match = line.match(/(\d+(?:\.\d+)?)\s*Kg/i);
      const ratioMatch = line.match(/（?(\d+(?:\.\d+)?)倍）?/);
      if (match && bigThree) {
        bigThree.bench_press_kg = parseFloat(match[1]);
        if (ratioMatch) bigThree.bench_ratio = parseFloat(ratioMatch[1]);
      }
    }
    if (line.includes("**三項總和**") && line.includes("Kg")) {
      const match = line.match(/(\d+(?:\.\d+)?)\s*Kg/i);
      if (match && bigThree) {
        bigThree.total_kg = parseFloat(match[1]);
      }
    }

    // 2. 月份標題
    const monthHeaderMatch = line.match(MONTH_HEADER_RE);
    if (monthHeaderMatch) {
      if (monthHeaderMatch[1]) {
        currentYear = parseInt(monthHeaderMatch[1], 10);
        lastSessionMonth = null;
      }
      continue;
    }

    // 3. 抓取單次訓練日標題
    const summaryMatch = line.match(SUMMARY_DATE_RE);
    if (summaryMatch) {
      const m = parseInt(summaryMatch[1], 10);
      const d = parseInt(summaryMatch[2], 10);
      if (lastSessionMonth !== null && m < lastSessionMonth - 6) currentYear++;
      lastSessionMonth = m;
      const rawTarget = summaryMatch[3].trim();
      const restPart = summaryMatch[4].trim();

      let targetMuscle: MuscleGroup = "胸";
      if (rawTarget.includes("胸")) targetMuscle = "胸";
      else if (rawTarget.includes("背")) targetMuscle = "背";
      else if (rawTarget.includes("腿")) targetMuscle = "腿";
      else if (rawTarget.includes("肩")) targetMuscle = "肩";
      else if (rawTarget.includes("臂") || rawTarget.includes("二頭") || rawTarget.includes("三頭")) targetMuscle = "手臂";
      else if (rawTarget.includes("核") || rawTarget.includes("腹")) targetMuscle = "核心";
      else if (rawTarget.includes("泳")) targetMuscle = "游泳";
      else if (rawTarget.includes("有氧") || rawTarget.includes("跑") || rawTarget.includes("馬拉松")) targetMuscle = "有氧";

      let location =
        targetMuscle === "游泳"
          ? "交大游泳池"
          : targetMuscle === "有氧"
          ? "其他"
          : currentYear === 2026
          ? m >= 9
            ? "三健客"
            : "交大健身房"
          : "三健客";

      const locMatch = restPart.match(/^-\s*([^\(\[\n]+?)(?:\s*-\s*第\s*\d+\s*次|\s*\(|\s*\[|$)/);
      const candidateLoc = locMatch?.[1]?.trim();
      if (candidateLoc && !/^第\s*\d+\s*次$/.test(candidateLoc)) {
        location = candidateLoc;
      } else if (restPart.includes("交大游泳池") || targetMuscle === "游泳") {
        location = "交大游泳池";
      } else if (restPart.includes("zyx家游泳池")) {
        location = "zyx家游泳池";
      } else if (restPart.includes("清大游泳池")) {
        location = "清大游泳池";
      } else if (restPart.includes("永和國民運動中心")) {
        location = "永和國民運動中心";
      } else if (restPart.includes("四號公園")) {
        location = "四號公園";
      } else if (restPart.includes("三健客")) {
        location = "三健客";
      } else if (restPart.includes("交大健身房")) {
        location = "交大健身房";
      }

      const idxMatch = restPart.match(/第\s*(\d+)\s*次/);
      const monthlyIndex = idxMatch ? parseInt(idxMatch[1], 10) : 1;

      const monthStr = m.toString().padStart(2, "0");
      const dayStr = d.toString().padStart(2, "0");
      const dateStr = `${currentYear}-${monthStr}-${dayStr}`;
      const monthKey = `${currentYear}-${monthStr}`;

      const sessNum = (sessionCountByDate[dateStr] || 0) + 1;
      sessionCountByDate[dateStr] = sessNum;
      const baseSessionId = idxMatch ? `session-${dateStr}-${monthlyIndex}` : `session-${dateStr}-${sessNum}`;
      // 同日「游泳（當日第 N 場）」與「重訓（當月第 N 次）」可能算出相同 id，撞號會讓兩場的組數互相覆蓋
      let sessionId = baseSessionId;
      for (let n = 2; usedSessionIds.has(sessionId); n++) sessionId = `${baseSessionId}-${n}`;
      usedSessionIds.add(sessionId);

      let displayTitle = `${m}/${d} (${rawTarget})`;
      if (restPart && (targetMuscle === "游泳" || targetMuscle === "有氧")) {
        displayTitle = `${m}/${d} (${rawTarget}) ${restPart}`.trim();
      } else {
        if (location) displayTitle += ` - ${location}`;
        if (idxMatch) displayTitle += ` - 第 ${monthlyIndex} 次`;
      }

      currentSession = {
        id: sessionId,
        date: dateStr,
        month_key: monthKey,
        display_title: displayTitle,
        target_muscle: targetMuscle,
        monthly_index: monthlyIndex,
        location: location,
        status: "completed",
        created_at: `${dateStr}T08:00:00.000Z`,
        updated_at: `${dateStr}T08:00:00.000Z`,
        sync_status: "synced",
      };
      sessions.push(currentSession);
      currentSessionSetOrder = 0;
      currentExercise = null;
      continue;
    }

    // 4. 抓取動作標題
    const isNonWeightSess = currentSession?.target_muscle === "游泳" || currentSession?.target_muscle === "有氧";
    const isExHeader =
      line.startsWith("- ") &&
      (line.includes("：") || line.includes(":")) &&
      !line.startsWith("- set") &&
      !line.includes("Kg x") &&
      !line.startsWith("- 自身體重 x") &&
      !line.includes("新機器 set") &&
      !line.includes("舊機器 set") &&
      (!isNonWeightSess || line.endsWith("：") || line.endsWith(":"));

    if (isExHeader && currentSession) {
      const rawEx = line.replace(/^-\s*/, "").split(/[：:]/)[0].trim();
      currentSourceName = rawEx.replace(WEIGHT_SUFFIX_RE, "").trim();
      if (rawEx.includes("額外加碼測試") || rawEx.includes("平板啞鈴")) {
        currentExercise = exerciseMap.get("啞鈴平臥推") || null;
        continue;
      }
      if (rawEx.includes("超級組")) {
        currentExercise = exerciseMap.get("自重引體向上") || null;
        continue;
      }

      const canonicalName = mapExerciseName(rawEx);
      if (exerciseMap.has(canonicalName)) {
        currentExercise = exerciseMap.get(canonicalName)!;
      } else {
        const newEx: Exercise = {
          id: `ex-${exerciseMap.size + 1}`,
          name: canonicalName,
          muscle_group: currentSession.target_muscle as MuscleGroup,
          weight_type: rawEx.includes("單邊重量")
            ? "dumbbell_single"
            : rawEx.includes("重量越重越容易")
            ? "assisted_inverse"
            : "machine_stack",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          sync_status: "synced",
        };
        exerciseMap.set(canonicalName, newEx);
        currentExercise = newEx;
      }
      continue;
    }

    // 5. 抓取組數 (Sets)
    const isSwimOrCardioSetLine =
      isNonWeightSess &&
      line.startsWith("- ") &&
      !isExHeader &&
      !line.startsWith("- set") &&
      !line.includes("Kg x");

    const isSetLine =
      isSwimOrCardioSetLine ||
      line.startsWith("- set") ||
      line.startsWith("set ") ||
      line.includes("Kg x") ||
      line.includes("自身體重 x") ||
      line.includes("0Kg x") ||
      /^\s*-\s*\d+(?:\.\d+)?Kg/.test(line) ||
      line.includes("平板啞鈴臥推:") ||
      line.includes("自身體重");

    if (currentSession && isSetLine) {
      if (isSwimOrCardioSetLine) {
        const actEx =
          currentSession.target_muscle === "游泳"
            ? exerciseMap.get("游泳")
            : exerciseMap.get("有氧運動");
        if (actEx) {
          currentSessionSetOrder++;
          const cleanActLine = line.replace(/^-\s*/, "").trim();
          sets.push({
            id: `set-${currentSession.id}-${currentSessionSetOrder}`,
            session_id: currentSession.id,
            exercise_id: actEx.id,
            set_order: currentSessionSetOrder,
            set_type: "normal",
            weight_kg: 0,
            reps: 1,
            is_completed: true,
            feedback: "completed",
            notes: cleanActLine,
            raw_text: cleanActLine,
            created_at: currentSession.created_at,
            updated_at: currentSession.updated_at,
            sync_status: "synced",
          });
        }
        continue;
      }

      // 處理超級組中同一行包含自重引體與槓鈴划船
      if (line.includes("引體") && line.includes("槓鈴划船")) {
        currentSessionSetOrder++;
        const pullupEx = exerciseMap.get("自重引體向上");
        if (pullupEx) {
          sets.push({
            id: `set-${currentSession.id}-${currentSessionSetOrder}`,
            session_id: currentSession.id,
            exercise_id: pullupEx.id,
            set_order: currentSessionSetOrder,
            set_type: "normal",
            weight_kg: 0,
            reps: 4,
            is_completed: true,
            raw_text: "自身體重 x4 + 休2",
            created_at: currentSession.created_at,
            updated_at: currentSession.updated_at,
            sync_status: "synced",
          });
        }
        currentSessionSetOrder++;
        const rowEx = exerciseMap.get("槓鈴划船");
        if (rowEx) {
          sets.push({
            id: `set-${currentSession.id}-${currentSessionSetOrder}`,
            session_id: currentSession.id,
            exercise_id: rowEx.id,
            set_order: currentSessionSetOrder,
            set_type: "normal",
            weight_kg: line.includes("30Kg") ? 30 : 35,
            reps: 10,
            is_completed: true,
            raw_text: `${line.includes("30Kg") ? 30 : 35}Kg x10`,
            created_at: currentSession.created_at,
            updated_at: currentSession.updated_at,
            sync_status: "synced",
          });
        }
        continue;
      }

      let activeEx: Exercise | null = currentExercise;
      if (line.includes("平板啞鈴臥推") || (line.includes("啞鈴") && line.includes("平推"))) {
        activeEx = exerciseMap.get("啞鈴平臥推") || currentExercise;
        currentExercise = activeEx;
        currentSourceName = "";
      }

      if (!activeEx) continue;

      currentSessionSetOrder++;
      const cleanLine = line.replace(/^-\s*/, "").trim();

      let setType: SetType = "normal";
      // 有「set N:」編號的是正式組：只有緊接在次數後的「熱身／激發」才算標記，
      // 寫在感受備註裡的（如「比熱身還輕」）視為備註，否則這組會從 PR 中消失
      const labelled = cleanLine.match(/^set\s*\d+:\s*.*?x\s*\d+(?:\.\d+)?(.*)$/i);
      const trailingNote = labelled?.[1].trim() || "";
      const isMarkerInNote =
        /熱身|激發|試重|測試/.test(trailingNote) &&
        !/^[(（]?(?:熱身|神經激發|激發|試重|測試)組?(?=$|[\s)）,，、])/.test(trailingNote) &&
        !trailingNote.includes("+");
      if (isMarkerInNote) setType = "normal";
      else if (cleanLine.includes("熱身") || cleanLine.includes("神經激發") || cleanLine.includes("測試")) setType = "warmup";
      else if (cleanLine.includes("遞減")) setType = "drop";

      const isFailure = cleanLine.includes("力竭") || cleanLine.includes("失敗");

      let weight = 0;
      let reps = 0;
      const mainPart = cleanLine.split("+")[0].trim();

      const wMatch = mainPart.match(/(\d+(?:\.\d+)?)\s*Kg(?:\([^\)]+\))?\s*x\s*(\d+(?:\.\d+)?)/i);
      const bwMatch = mainPart.match(/(?:自身體重|0Kg)?\s*x\s*(\d+(?:\.\d+)?)/i);

      if (wMatch) {
        weight = parseFloat(wMatch[1]);
        reps = Math.round(parseFloat(wMatch[2]));
      } else if (bwMatch) {
        weight = 0;
        reps = Math.round(parseFloat(bwMatch[1]));
      } else if (cleanLine.includes("自身體重") || cleanLine.includes("0Kg")) {
        const m = cleanLine.match(/x\s*(\d+(?:\.\d+)?)/);
        if (m) reps = Math.round(parseFloat(m[1]));
      }

      let forcedReps = 0;
      const fMatch = cleanLine.match(/[+＋]?\s*(?:補|輔助|輔)\s*(\d+)/);
      if (fMatch) forcedReps = parseInt(fMatch[1], 10);

      let restPause: string | undefined = undefined;
      if (cleanLine.includes("+ 休") || cleanLine.includes("+ 休息") || cleanLine.includes("遞減") || cleanLine.includes("+ 補")) {
        const parts = cleanLine.split("+");
        if (parts.length > 1) restPause = parts.slice(1).join("+").trim();
      }

      const fbMatches = Array.from(cleanLine.matchAll(/[\(（](.*?)[\)）]/g))
        .map((m) => m[1].trim())
        .filter((txt) => txt && txt !== "遞減組");
      const feedback = fbMatches.length > 0 ? fbMatches[0] : undefined;

      const setId = `set-${currentSession.id}-${currentSessionSetOrder}`;
      if (currentSourceName) sourceExerciseNames[setId] = currentSourceName;
      sets.push({
        id: setId,
        session_id: currentSession.id,
        exercise_id: activeEx.id,
        set_order: currentSessionSetOrder,
        set_type: setType,
        weight_kg: weight,
        reps: reps,
        forced_reps: forcedReps > 0 ? forcedReps : undefined,
        rest_pause_detail: restPause,
        is_failure: isFailure,
        is_completed: true,
        feedback: feedback,
        notes: isMarkerInNote ? trailingNote : undefined,
        raw_text: cleanLine,
        created_at: currentSession.created_at,
        updated_at: currentSession.updated_at,
        sync_status: "synced",
      });
    }
  }

  return {
    bigThree,
    sessions,
    exercises: Array.from(exerciseMap.values()),
    sets,
    sourceExerciseNames,
  };
}