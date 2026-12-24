"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  evenXPositions,
  nearestIndex,
  niceTicksFromZero,
  pearsonCorrelation,
  pickLabelIndices,
  timeXPositions,
} from "./chart-math";

// 量測圖表容器實際寬度，讓 SVG 以 1:1 比例繪製（文字與圓點不再被拉伸或壓扁）
function useMeasuredWidth(fallback = 500) {
  const [width, setWidth] = useState(fallback);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => setNode(el), []);
  useEffect(() => {
    if (!node) return;
    const apply = () => {
      const w = Math.round(node.getBoundingClientRect().width);
      if (w > 0) setWidth((prev) => (prev === w ? prev : w));
    };
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(apply);
    ro.observe(node);
    return () => ro.disconnect();
  }, [node]);
  return [ref, Math.max(240, width)] as const;
}

const AXIS_TEXT = "#9ca3af";

/** 圖表資料變動（切換時段、範圍）後，舊的選取索引可能超出範圍，一律視為未選取 */
function clampHover(index: number | null, count: number): number | null {
  return index !== null && index >= 0 && index < count ? index : null;
}

/** X 軸標籤：抽樣避免重疊；選取中的點一定顯示，並讓開與它相鄰的標籤 */
function resolveAxisLabels(xs: number[], minGap: number, hover: number | null): number[] {
  const picked = pickLabelIndices(xs, minGap);
  if (hover === null || picked.includes(hover)) return picked;
  return [...picked.filter((i) => Math.abs(xs[i] - xs[hover]) >= minGap), hover].sort((a, b) => a - b);
}

/** 三張圖表共用的 SVG 外框：滑鼠懸停、觸控拖曳與鍵盤左右鍵皆可逐點查看 */
function ChartFrame({
  boxRef,
  width,
  height,
  xs,
  hover,
  onHover,
  label,
  children,
}: {
  boxRef: (el: HTMLDivElement | null) => void;
  width: number;
  height: number;
  xs: number[];
  hover: number | null;
  onHover: (index: number | null) => void;
  label: string;
  children: React.ReactNode;
}) {
  const scrubbingRef = useRef(false);

  const inspect = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const idx = nearestIndex(xs, ((e.clientX - rect.left) / rect.width) * width);
    if (idx !== null && idx !== hover) onHover(idx);
  };

  return (
    <div ref={boxRef} className="relative block w-full min-w-0 max-w-full overflow-hidden">
      <svg
        width="100%"
        height={height}
        preserveAspectRatio="xMidYMid meet"
        viewBox={`0 0 ${width} ${height}`}
        style={{ height }}
        className="block w-full min-w-0 max-w-full touch-pan-y cursor-crosshair rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-emerald-500/60"
        role="group"
        aria-label={`${label}，可用左右方向鍵逐點查看`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Escape") return onHover(null);
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const from = hover ?? xs.length - 1;
          onHover(Math.max(0, Math.min(xs.length - 1, from + (e.key === "ArrowLeft" ? -1 : 1))));
        }}
        onPointerDown={(e) => {
          scrubbingRef.current = e.pointerType !== "mouse";
          inspect(e);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" || scrubbingRef.current) inspect(e);
        }}
        onPointerUp={() => {
          scrubbingRef.current = false;
        }}
        onPointerCancel={() => {
          scrubbingRef.current = false;
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") onHover(null);
        }}
      >
        {/* 事件一律由最外層 svg 接收，避免觸控拖曳中節點重繪而中斷 */}
        <g pointerEvents="none">{children}</g>
      </svg>
    </div>
  );
}

function BackToLatestButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-[11px] px-2 py-1 rounded-lg bg-[#12141c] border border-[#262b3d] text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
    >
      回最新
    </button>
  );
}

function CrosshairLine({ x, top, bottom }: { x: number; top: number; bottom: number }) {
  return (
    <line x1={x} y1={top} x2={x} y2={bottom} stroke="#6b7280" strokeWidth="1.5" strokeDasharray="2 2" />
  );
}

/** 日期型 X 軸標籤：同一年顯示 MM/DD，跨年度時加上年份避免混淆 */
function DateAxisLabels({
  xs,
  dates,
  y,
  hover,
}: {
  xs: number[];
  dates: string[];
  y: number;
  hover: number | null;
}) {
  const years = new Set(dates.map((d) => d.slice(0, 4)));
  const format = (d: string) => (years.size > 1 ? d.slice(2, 10) : d.slice(5, 10)).replace(/-/g, "/");
  return (
    <>
      {resolveAxisLabels(xs, years.size > 1 ? 88 : 64, hover).map((i) => (
        <text
          key={i}
          x={xs[i]}
          y={y}
          textAnchor={xs.length === 1 ? "middle" : i === 0 ? "start" : i === xs.length - 1 ? "end" : "middle"}
          fill={hover === i ? "#ffffff" : AXIS_TEXT}
          fontSize="10"
          fontWeight={hover === i ? "bold" : "normal"}
        >
          {format(dates[i])}
        </text>
      ))}
    </>
  );
}

interface MonthData {
  monthKey: string;
  monthLabel: string;
  bench: number;
  squat: number;
  deadlift: number;
  total: number;
}

// -------------------------------------------------------------
// 1. 每月三項最高重量成長曲線 (SVG 原生零依賴圖表)
// -------------------------------------------------------------
export function MonthlyTrendSvgChart({ data }: { data: MonthData[] }) {
  const [rawHoverIndex, setHoverIndex] = useState<number | null>(null);
  const [chartBoxRef, measuredWidth] = useMeasuredWidth();

  const validData = Array.isArray(data)
    ? data.filter(
        (d) =>
          d &&
          typeof d === "object" &&
          typeof d.monthLabel === "string"
      )
    : [];

  if (!validData.some((d) => d.bench > 0 || d.squat > 0 || d.deadlift > 0)) {
    return (
      <div className="h-56 flex items-center justify-center text-xs text-gray-500 bg-[#141620] rounded-xl border border-[#262b3d]/50">
        尚無三項訓練紀錄
      </div>
    );
  }

  // 計算數值極值以映射 Y 軸
  const allVals = validData
    .flatMap((d) => [Number(d.bench) || 0, Number(d.squat) || 0, Number(d.deadlift) || 0])
    .filter((v) => v > 0);
  const yTicks = niceTicksFromZero(allVals.length > 0 ? Math.max(...allVals) : 0);
  const minVal = 0;
  const maxVal = yTicks[yTicks.length - 1];

  const width = measuredWidth;
  const height = 224;
  const padLeft = 35;
  const padRight = 15;
  const padTop = 20;
  const padBottom = 30;

  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);

  const xs = evenXPositions(validData.length, padLeft, plotW);
  const getX = (idx: number) => xs[idx];
  const hoverIndex = clampHover(rawHoverIndex, validData.length);

  const getY = (rawVal: any) => {
    const val = Number(rawVal) || 0;
    const range = maxVal - minVal;
    if (range <= 0 || !isFinite(range)) return padTop + plotH / 2;
    const ratio = Math.max(0, Math.min(1, (val - minVal) / range));
    const y = padTop + plotH - ratio * plotH;
    return isFinite(y) ? Math.round(y * 10) / 10 : padTop + plotH / 2;
  };

  // 該月沒練到的項目不畫點，折線直接連到下一個有紀錄的月份（不可掉到 0 造成重量暴跌的假象）
  const linePoints = (key: "bench" | "squat" | "deadlift") =>
    validData
      .map((d, i) => (Number(d[key]) > 0 ? `${getX(i)},${getY(d[key])}` : null))
      .filter((pt): pt is string => pt !== null)
      .join(" ");
  const benchPoints = linePoints("bench");
  const squatPoints = linePoints("squat");
  const deadPoints = linePoints("deadlift");

  // 資料跨年度時，軸標籤改為 YY/MM，避免兩個「12月」無法分辨
  const spansYears = new Set(validData.map((d) => String(d.monthKey).slice(0, 4))).size > 1;
  const axisLabel = (d: MonthData) =>
    spansYears && /^\d{4}-\d{2}/.test(d.monthKey) ? d.monthKey.slice(2, 7).replace("-", "/") : d.monthLabel;
  const fullMonthLabel = (d: MonthData) =>
    /^\d{4}-\d{2}/.test(d.monthKey) ? `${d.monthKey.slice(0, 4)} 年 ${d.monthLabel}` : d.monthLabel;

  const activeData =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < validData.length
      ? validData[hoverIndex]
      : validData[validData.length - 1];
  const isInspectingEarlier = hoverIndex !== null && hoverIndex < validData.length - 1;

  return (
    <div className="w-full min-w-0 max-w-full space-y-2 relative select-none">
      <ChartFrame
        boxRef={chartBoxRef}
        width={width}
        height={height}
        xs={xs}
        hover={hoverIndex}
        onHover={setHoverIndex}
        label="每月三項最高重量圖"
      >
          {/* 背景橫向網格線與 Y 軸標籤 */}
          {yTicks.map((tick) => {
            const y = getY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#262b3d"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill={AXIS_TEXT}
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* X 軸刻度文字 */}
          {resolveAxisLabels(xs, 42, hoverIndex).map((i) => (
            <text
              key={validData[i].monthKey || i}
              x={getX(i)}
              y={height - 8}
              textAnchor="middle"
              fill={hoverIndex === i ? "#ffffff" : AXIS_TEXT}
              fontSize="11"
              fontWeight={hoverIndex === i ? "bold" : "normal"}
            >
              {axisLabel(validData[i])}
            </text>
          ))}

          {/* 垂直選取輔助線 */}
          {hoverIndex !== null && (
            <CrosshairLine x={getX(hoverIndex)} top={padTop} bottom={height - padBottom} />
          )}

          {/* 臥推線 (紅色) */}
          {benchPoints && (
            <polyline
              fill="none"
              stroke="#f87171"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={benchPoints}
            />
          )}

          {/* 深蹲線 (綠色) */}
          {squatPoints && (
            <polyline
              fill="none"
              stroke="#10b981"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={squatPoints}
            />
          )}

          {/* 硬舉線 (藍色) */}
          {deadPoints && (
            <polyline
              fill="none"
              stroke="#60a5fa"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={deadPoints}
            />
          )}

          {/* 數據節點圓點 */}
          {validData.map((d, i) => {
            const x = getX(i);
            const bY = getY(d.bench);
            const sY = getY(d.squat);
            const dY = getY(d.deadlift);

            return (
              <g key={i}>
                {/* 臥推點 */}
                {d.bench > 0 && (
                  <circle
                    cx={x}
                    cy={bY}
                    r={hoverIndex === i ? 5 : 3.5}
                    fill="#f87171"
                    stroke="#12141c"
                    strokeWidth="1.5"
                  />
                )}
                {/* 深蹲點 */}
                {d.squat > 0 && (
                  <circle
                    cx={x}
                    cy={sY}
                    r={hoverIndex === i ? 5 : 3.5}
                    fill="#10b981"
                    stroke="#12141c"
                    strokeWidth="1.5"
                  />
                )}
                {/* 硬舉點 */}
                {d.deadlift > 0 && (
                  <circle
                    cx={x}
                    cy={dY}
                    r={hoverIndex === i ? 5 : 3.5}
                    fill="#60a5fa"
                    stroke="#12141c"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            );
          })}
      </ChartFrame>

      {/* 互動數據卡 (Tooltip Card) */}
      {activeData && (
        <div className="bg-[#181b26] border border-[#374151] rounded-xl p-3 text-xs shadow-xl space-y-1.5 flex items-center justify-between flex-wrap gap-2">
          <div className="font-bold text-white flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
            <span>{fullMonthLabel(activeData)}實測最高</span>
            {isInspectingEarlier ? (
              <BackToLatestButton onClick={() => setHoverIndex(null)} />
            ) : validData.length > 1 ? (
              <span className="text-[11px] font-normal text-gray-400">點圖表可查各月</span>
            ) : null}
          </div>
          <div className="flex items-center flex-wrap gap-x-3 gap-y-1">
            <span className="text-red-300 font-bold">
              臥推: <strong className="text-white">{activeData.bench > 0 ? `${activeData.bench}kg` : "-"}</strong>
            </span>
            <span className="text-emerald-300 font-bold">
              深蹲: <strong className="text-white">{activeData.squat > 0 ? `${activeData.squat}kg` : "-"}</strong>
            </span>
            <span className="text-blue-300 font-bold">
              硬舉: <strong className="text-white">{activeData.deadlift > 0 ? `${activeData.deadlift}kg` : "-"}</strong>
            </span>
            <span className="text-amber-400 font-black sm:border-l sm:border-[#262b3d] sm:pl-3">
              {activeData.bench > 0 && activeData.squat > 0 && activeData.deadlift > 0 ? "總和" : "已測合計"}:{" "}
              {activeData.total > 0 ? `${activeData.total}kg` : "-"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// -------------------------------------------------------------
// 2. 單一趨勢線原生 SVG 圖表 (體重 / 體脂走勢 / InBody)
// -------------------------------------------------------------
export interface SingleSeriesPoint {
  date: string;
  fullDate: string;
  value: number;
  extra?: string;
}

export function SingleMetricSvgChart({
  data,
  color = "#06b6d4",
  unit = "kg",
  metricName = "數值",
  timeScale = false,
  emptyText = "尚無足夠數據繪製趨勢圖",
  formatValue = String,
}: {
  data: SingleSeriesPoint[];
  color?: string;
  unit?: string;
  metricName?: string;
  /** X 軸依實際日期比例排列（適合每日量測）；預設為逐筆等距 */
  timeScale?: boolean;
  emptyText?: string;
  /** 刻度與數值的顯示格式（例如秒數顯示為 3:10） */
  formatValue?: (value: number) => string;
}) {
  const [rawHoverIndex, setHoverIndex] = useState<number | null>(null);
  const [chartBoxRef, measuredWidth] = useMeasuredWidth();
  const gradId = useId().replace(/:/g, "");

  const validData = Array.isArray(data)
    ? data
        .filter((d) => d && typeof d.value === "number" && !isNaN(d.value) && isFinite(d.value))
        .map((d) => ({
          ...d,
          date: String(d.date || ""),
          fullDate: String(d.fullDate || d.date || ""),
        }))
    : [];

  if (validData.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-gray-500 bg-[#141620] rounded-xl border border-[#262b3d]/50">
        {emptyText}
      </div>
    );
  }

  const values = validData.map((d) => d.value);
  const minVal = Math.max(0, Math.floor(Math.min(...values) - 1));
  const maxVal = Math.ceil(Math.max(...values) + 1);

  const width = measuredWidth;
  const height = 176;
  const padLeft = 35;
  const padRight = 15;
  const padTop = 15;
  const padBottom = 25;

  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);

  const xs = timeScale
    ? timeXPositions(validData.map((d) => d.fullDate), padLeft, plotW)
    : evenXPositions(validData.length, padLeft, plotW);
  const getX = (idx: number) => xs[idx];
  const hoverIndex = clampHover(rawHoverIndex, validData.length);

  const getY = (rawVal: number) => {
    const val = Number(rawVal);
    if (!isFinite(val)) return padTop + plotH / 2;
    const range = maxVal - minVal;
    if (range <= 0 || !isFinite(range)) return padTop + plotH / 2;
    const ratio = Math.max(0, Math.min(1, (val - minVal) / range));
    const y = padTop + plotH - ratio * plotH;
    return isFinite(y) ? Math.round(y * 10) / 10 : padTop + plotH / 2;
  };

  const isDense = plotW / validData.length < 8;
  const pointList = validData.map((d, i) => `${getX(i)},${getY(d.value)}`);
  const pointsStr = pointList.join(" ");

  // 面積填充漸層路徑
  const firstX = getX(0);
  const lastX = getX(validData.length - 1);
  const bottomY = height - padBottom;
  const areaPath =
    validData.length > 0 && pointsStr
      ? `M ${firstX},${bottomY} L ${pointList.join(" L ")} L ${lastX},${bottomY} Z`
      : "";

  const yTicks = [
    minVal,
    Math.round((minVal + (maxVal - minVal) * 0.5) * 10) / 10,
    maxVal,
  ];

  const activeItem =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < validData.length
      ? validData[hoverIndex]
      : validData[validData.length - 1];
  const isInspectingEarlier = hoverIndex !== null && hoverIndex < validData.length - 1;


  return (
    <div className="w-full min-w-0 max-w-full space-y-1.5 relative select-none">
      <ChartFrame
        boxRef={chartBoxRef}
        width={width}
        height={height}
        xs={xs}
        hover={hoverIndex}
        onHover={setHoverIndex}
        label={`${metricName}趨勢圖`}
      >
          <defs>
            <linearGradient id={`grad-${gradId}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={color} stopOpacity="0.25" />
              <stop offset="100%" stopColor={color} stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* 橫向網格線 */}
          {yTicks.map((tick) => {
            const y = getY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#262b3d"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill={AXIS_TEXT}
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {formatValue(tick)}
                </text>
              </g>
            );
          })}

          {/* X 軸日期刻度 (取樣顯示首末與中間) */}
          <DateAxisLabels xs={xs} dates={validData.map((d) => d.fullDate)} y={height - 6} hover={hoverIndex} />

          {/* 垂直指示線 */}
          {hoverIndex !== null && (
            <CrosshairLine x={getX(hoverIndex)} top={padTop} bottom={height - padBottom} />
          )}

          {/* 面積微光 */}
          {areaPath && (
            <path d={areaPath} fill={`url(#grad-${gradId})`} />
          )}

          {/* 折線 */}
          {pointsStr && (
            <polyline
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={pointsStr}
            />
          )}

          {/* 數據節點圓點 */}
          {validData.map((d, i) => {
            // 點太密時只畫折線，保留選取中與最新一點
            const isActive = activeItem === d;
            if (isDense && !isActive) return null;
            return (
              <circle
                key={i}
                cx={getX(i)}
                cy={getY(d.value)}
                r={isActive ? 4.5 : 3}
                fill={color}
                stroke="#12141c"
                strokeWidth="1"
              />
            );
          })}
      </ChartFrame>

      {/* 互動資訊列 */}
      {activeItem && (
        <div className="bg-[#181b26] border border-[#262b3d] rounded-xl px-3 py-1.5 text-xs flex items-center justify-between flex-wrap gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-gray-300 font-mono break-words min-w-0">
              {activeItem.fullDate} {activeItem.extra ? `(${activeItem.extra})` : ""}
            </span>
            {isInspectingEarlier && (
              <BackToLatestButton onClick={() => setHoverIndex(null)} />
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-gray-400 text-[11px]">{metricName}:</span>
            <strong className="font-bold text-white text-sm" style={{ color }}>
              {formatValue(activeItem.value)} {unit}
            </strong>
          </div>
        </div>
      )}
    </div>
  );
}

// -------------------------------------------------------------
// 3. 水 - 肌 - 脂 三指標連動對照圖 (Tri-Metric Correlation SVG Chart)
// -------------------------------------------------------------
export interface InBodyTriPoint {
  date: string;
  fullDate: string;
  smm: number;
  water?: number;
  pbf: number;
  weight: number;
  extra?: string;
}

export function TriMetricCorrelationSvgChart({ data }: { data: InBodyTriPoint[] }) {
  const [rawHoverIndex, setHoverIndex] = useState<number | null>(null);
  const [chartBoxRef, measuredWidth] = useMeasuredWidth();
  const [showWater, setShowWater] = useState(true);
  const [showSmm, setShowSmm] = useState(true);
  const [showPbf, setShowPbf] = useState(true);

  const validData = Array.isArray(data)
    ? data.filter(
        (d) =>
          d &&
          typeof d.smm === "number" &&
          typeof d.pbf === "number" &&
          isFinite(d.smm) &&
          isFinite(d.pbf)
      )
    : [];

  if (validData.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center text-xs text-gray-500 bg-[#141620] rounded-xl border border-[#262b3d]/50">
        尚無足夠數據繪製關聯對照圖
      </div>
    );
  }

  const hasValidWater = (val?: number): val is number =>
    typeof val === "number" && isFinite(val) && val > 0;

  const waterSmmCorrelation = pearsonCorrelation(
    validData.filter((d) => hasValidWater(d.water)).map((d) => [d.water as number, d.smm])
  );

  const waterVals = validData.map((d) => d.water).filter(hasValidWater);
  const smmVals = validData.map((d) => d.smm);
  const pbfVals = validData.map((d) => d.pbf);

  const minWater = waterVals.length > 0 ? Math.floor(Math.min(...waterVals) * 10) / 10 - 0.2 : 0;
  const maxWater = waterVals.length > 0 ? Math.ceil(Math.max(...waterVals) * 10) / 10 + 0.2 : 1;

  const minSmm = Math.floor(Math.min(...smmVals) * 10) / 10 - 0.2;
  const maxSmm = Math.ceil(Math.max(...smmVals) * 10) / 10 + 0.2;

  const minPbf = Math.floor(Math.min(...pbfVals) * 10) / 10 - 0.5;
  const maxPbf = Math.ceil(Math.max(...pbfVals) * 10) / 10 + 0.5;

  const width = measuredWidth;
  const height = 192;
  const padLeft = 40;
  const padRight = 15;
  const padTop = 20;
  const padBottom = 25;

  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);

  const xs = evenXPositions(validData.length, padLeft, plotW);
  const getX = (idx: number) => xs[idx];
  const hoverIndex = clampHover(rawHoverIndex, validData.length);

  const getNormY = (val: number, min: number, max: number) => {
    const range = max - min;
    if (range <= 0 || !isFinite(range)) return padTop + plotH / 2;
    const ratio = Math.max(0, Math.min(1, (val - min) / range));
    const y = padTop + plotH - ratio * plotH;
    return isFinite(y) ? Math.round(y * 10) / 10 : padTop + plotH / 2;
  };

  const waterPoints = validData
    .map((d, i) => (hasValidWater(d.water) ? `${getX(i)},${getNormY(d.water, minWater, maxWater)}` : null))
    .filter((pt): pt is string => pt !== null)
    .join(" ");
  const smmPoints = validData.map((d, i) => `${getX(i)},${getNormY(d.smm, minSmm, maxSmm)}`).join(" ");
  const pbfPoints = validData.map((d, i) => `${getX(i)},${getNormY(d.pbf, minPbf, maxPbf)}`).join(" ");

  const curIndex = hoverIndex !== null && hoverIndex >= 0 && hoverIndex < validData.length
    ? hoverIndex
    : validData.length - 1;
  const activeItem = validData[curIndex];
  const prevItem = curIndex > 0 ? validData[curIndex - 1] : null;

  const prevValidWaterItem = (() => {
    for (let j = curIndex - 1; j >= 0; j--) {
      if (hasValidWater(validData[j].water)) return validData[j];
    }
    return null;
  })();

  const dWater =
    prevValidWaterItem && activeItem && hasValidWater(activeItem.water) && hasValidWater(prevValidWaterItem.water)
      ? Math.round((activeItem.water - prevValidWaterItem.water) * 10) / 10
      : null;
  const dSmm = prevItem && activeItem ? Math.round((activeItem.smm - prevItem.smm) * 10) / 10 : null;
  const dPbf = prevItem && activeItem ? Math.round((activeItem.pbf - prevItem.pbf) * 10) / 10 : null;
  const dWeight = prevItem && activeItem ? Math.round((activeItem.weight - prevItem.weight) * 10) / 10 : null;

  const isHydrationShift = dWater !== null && Math.abs(dWater) >= 0.4;

  const isInspectingEarlier = hoverIndex !== null && hoverIndex < validData.length - 1;

  return (
    <div className="w-full min-w-0 max-w-full space-y-2 relative select-none">
      {/* 互動式圖例過濾按鈕 */}
      <div className="flex items-center justify-between text-[11px] px-1 flex-wrap gap-2">
        <div className="flex items-center flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={showWater}
            onClick={() => setShowWater(!showWater)}
            className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
              showWater
                ? "bg-sky-500/20 text-sky-300 border-sky-500/50 shadow-sm"
                : "bg-[#181b26] text-gray-500 border-[#262b3d] opacity-50 line-through"
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-sky-400 inline-block"></span>
            總水重 (L)
          </button>
          <button
            type="button"
            aria-pressed={showSmm}
            onClick={() => setShowSmm(!showSmm)}
            className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
              showSmm
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50 shadow-sm"
                : "bg-[#181b26] text-gray-500 border-[#262b3d] opacity-50 line-through"
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block"></span>
            骨骼肌 (kg)
          </button>
          <button
            type="button"
            aria-pressed={showPbf}
            onClick={() => setShowPbf(!showPbf)}
            className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
              showPbf
                ? "bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-sm"
                : "bg-[#181b26] text-gray-500 border-[#262b3d] opacity-50 line-through"
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-amber-400 inline-block"></span>
            體脂率 (%)
          </button>
        </div>
        {waterSmmCorrelation !== null && (
          <span className="text-[11px] text-gray-400">
            水肌相關係數{" "}
            <strong className="text-purple-300 font-bold font-mono">{waterSmmCorrelation.toFixed(2)}</strong>
          </span>
        )}
      </div>

      {/* SVG Chart */}
      <ChartFrame
        boxRef={chartBoxRef}
        width={width}
        height={height}
        xs={xs}
        hover={hoverIndex}
        onHover={setHoverIndex}
        label="水重、骨骼肌、體脂率對照圖"
      >
          {/* 橫向參考線 */}
          {[0, 0.5, 1].map((ratio) => {
            const y = padTop + plotH * (1 - ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#262b3d"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill={AXIS_TEXT}
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {ratio === 1 ? "最高" : ratio === 0 ? "最低" : "中間"}
                </text>
              </g>
            );
          })}

          {/* X 軸刻度 */}
          <DateAxisLabels xs={xs} dates={validData.map((d) => d.fullDate)} y={height - 6} hover={hoverIndex} />

          {/* 垂直指示線 */}
          {hoverIndex !== null && (
            <CrosshairLine x={getX(hoverIndex)} top={padTop} bottom={height - padBottom} />
          )}

          {/* 折線 1: 體脂率 (橘色虛線，呈鏡像反比蹺蹺板) */}
          {showPbf && (
            <polyline
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="4 2"
              points={pbfPoints}
            />
          )}

          {/* 折線 2: 總水重 (天藍色) */}
          {showWater && waterPoints && (
            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={waterPoints}
            />
          )}

          {/* 折線 3: 骨骼肌重 (翡翠綠，與水重幾乎重疊) */}
          {showSmm && (
            <polyline
              fill="none"
              stroke="#10b981"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={smmPoints}
            />
          )}

          {/* 互動觸控區域與節點圓點 */}
          {validData.map((d, i) => (
            <g key={i}>
              {showWater && hasValidWater(d.water) && (
                <circle
                  cx={getX(i)}
                  cy={getNormY(d.water, minWater, maxWater)}
                  r={curIndex === i ? 4 : 2}
                  fill="#38bdf8"
                  stroke="#12141c"
                  strokeWidth="1"
                />
              )}
              {showSmm && (
                <circle
                  cx={getX(i)}
                  cy={getNormY(d.smm, minSmm, maxSmm)}
                  r={curIndex === i ? 4 : 2}
                  fill="#10b981"
                  stroke="#12141c"
                  strokeWidth="1"
                />
              )}
              {showPbf && (
                <circle
                  cx={getX(i)}
                  cy={getNormY(d.pbf, minPbf, maxPbf)}
                  r={curIndex === i ? 4 : 2}
                  fill="#f59e0b"
                  stroke="#12141c"
                  strokeWidth="1"
                />
              )}
            </g>
          ))}
      </ChartFrame>

      {/* 互動數值資訊看板 */}
      {activeItem && (
        <div className="bg-[#181b26] border border-[#262b3d] rounded-xl p-2.5 text-xs space-y-2">
          <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-1.5 flex-wrap gap-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-gray-300 font-mono font-bold">
                📅 {activeItem.fullDate}
              </span>
              <span className="text-[10px] text-gray-400 bg-[#12141c] px-1.5 py-0.5 rounded border border-[#262b3d]">
                {activeItem.extra || "實測紀錄"}
              </span>
              {isInspectingEarlier && (
                <BackToLatestButton onClick={() => setHoverIndex(null)} />
              )}
            </div>
            {prevItem && (
              <span className="text-[10px] text-gray-500 font-mono">
                對比上次: {prevItem.date} {prevItem.fullDate.split(" ")[1] || ""}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5 text-center">
            <div className="bg-[#12141c] p-1.5 rounded-lg border border-sky-500/30">
              <span className="text-[10px] text-sky-400 block font-bold">💧 總水重</span>
              <strong className="text-sky-300 text-sm font-black">
                {hasValidWater(activeItem.water) ? `${activeItem.water} L` : "—"}
              </strong>
              {dWater !== null && (
                <span className={`text-[10px] block font-mono font-bold ${dWater > 0 ? "text-sky-400" : dWater < 0 ? "text-amber-400" : "text-gray-400"}`}>
                  {dWater > 0 ? `+${dWater}` : dWater} L
                </span>
              )}
            </div>

            <div className="bg-[#12141c] p-1.5 rounded-lg border border-emerald-500/30">
              <span className="text-[10px] text-emerald-400 block font-bold">💪 骨骼肌</span>
              <strong className="text-emerald-300 text-sm font-black">{activeItem.smm} kg</strong>
              {dSmm !== null && (
                <span className={`text-[10px] block font-mono font-bold ${dSmm > 0 ? "text-emerald-400" : dSmm < 0 ? "text-rose-400" : "text-gray-400"}`}>
                  {dSmm > 0 ? `+${dSmm}` : dSmm} kg
                </span>
              )}
            </div>

            <div className="bg-[#12141c] p-1.5 rounded-lg border border-amber-500/30">
              <span className="text-[10px] text-amber-400 block font-bold">🔥 體脂率</span>
              <strong className="text-amber-300 text-sm font-black">{activeItem.pbf}%</strong>
              {dPbf !== null && (
                <span className={`text-[10px] block font-mono font-bold ${dPbf > 0 ? "text-rose-400" : dPbf < 0 ? "text-emerald-400" : "text-gray-400"}`}>
                  {dPbf > 0 ? `+${dPbf}` : dPbf}%
                </span>
              )}
            </div>

            <div className="bg-[#12141c] p-1.5 rounded-lg border border-gray-600/30">
              <span className="text-[10px] text-gray-400 block font-bold">⚖️ 實測體重</span>
              <strong className="text-white text-sm font-black">{activeItem.weight} kg</strong>
              {dWeight !== null && (
                <span className="text-[10px] block font-mono text-gray-400">
                  {dWeight > 0 ? `+${dWeight}` : dWeight} kg
                </span>
              )}
            </div>
          </div>

          {/* 波動即時診斷提示 */}
          {isHydrationShift && (
            <div className="bg-purple-950/30 border border-purple-500/40 rounded-lg p-2 text-[11px] text-purple-200 flex items-start gap-1.5">
              <span className="text-xs">⚡</span>
              <div>
                <strong>顯著水分連動事件：</strong>
                水分相較前次變動 <span className="font-mono font-bold text-sky-300">{dWater !== null && dWater > 0 ? `+${dWater}` : dWater} L</span>，
                牽引骨骼肌同步變動 <span className="font-mono font-bold text-emerald-300">{dSmm !== null && dSmm > 0 ? `+${dSmm}` : (dSmm ?? 0)} kg</span>，
                同時體脂率呈相反鏡像變動 <span className="font-mono font-bold text-amber-300">{dPbf !== null && dPbf > 0 ? `+${dPbf}` : (dPbf ?? 0)}%</span>。
                此為標準的 BIA 生理儲水波動！
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
