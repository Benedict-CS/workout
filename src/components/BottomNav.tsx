"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  CalendarDays,
  Dumbbell,
  Play,
  Plus,
  Settings,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { useActiveSessionId } from "@/hooks/useActiveSession";

function NavItem({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex flex-col items-center justify-center gap-1 min-h-12 py-1.5 px-1 sm:px-2.5 rounded-xl transition-colors duration-200 active:scale-95 whitespace-nowrap min-w-0 border ${
        active
          ? "text-emerald-400 font-black bg-emerald-500/10 border-emerald-500/25"
          : "text-gray-400 hover:text-gray-200 border-transparent"
      }`}
    >
      <Icon className={`w-5 h-5 shrink-0 ${active ? "stroke-[2.5]" : ""}`} />
      <span className="text-[11px] sm:text-xs leading-tight">{label}</span>
    </Link>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const activeSessionId = useActiveSessionId();

  const isExercises = pathname.startsWith("/exercises");
  // 只有正在看「進行中那場」才算訓練中；翻閱已完成的舊訓練時，中間按鈕仍可繼續或開新訓練
  const isInActiveWorkout = !!activeSessionId && pathname === `/workout/${activeSessionId}`;
  const hasOngoingWorkout = !!activeSessionId && !isInActiveWorkout;

  const center = isInActiveWorkout
    ? { href: pathname, label: "訓練中", Icon: Dumbbell }
    : hasOngoingWorkout
    ? { href: `/workout/${activeSessionId}`, label: "繼續訓練", Icon: Play }
    : { href: "/workout/new", label: "開新訓練", Icon: Plus };

  return (
    <nav
      aria-label="主要導覽"
      className="fixed bottom-0 left-0 right-0 z-40 bg-[#0b0d14]/90 backdrop-blur-xl border-t border-[#262b3d]/80 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-1.5 pb-[max(0.6rem,env(safe-area-inset-bottom))] select-none shadow-[0_-8px_30px_rgba(0,0,0,0.6)]"
    >
      <div className="max-w-2xl lg:max-w-3xl mx-auto grid grid-cols-5 items-center gap-1 text-xs font-semibold">
        <NavItem href="/" label="訓練日誌" icon={Activity} active={pathname === "/"} />
        <NavItem href="/history" label="歷史月曆" icon={CalendarDays} active={pathname === "/history"} />

        {/* 中間核心按鈕：開新訓練 / 繼續進行中的訓練 */}
        <Link
          href={center.href}
          aria-current={isInActiveWorkout || pathname === center.href ? "page" : undefined}
          className="group flex flex-col items-center justify-self-center -mt-5 shrink-0"
        >
          <span
            className={`relative flex items-center justify-center w-12 h-12 rounded-full text-black transition-all group-active:scale-90 ${
              hasOngoingWorkout
                ? "bg-amber-400 ring-4 ring-amber-400/40 shadow-[0_0_20px_rgba(245,158,11,0.45)]"
                : isInActiveWorkout || pathname === "/workout/new"
                ? "bg-emerald-400 ring-4 ring-emerald-400/50"
                : "bg-emerald-500 group-hover:bg-emerald-400 shadow-[0_0_15px_rgba(16,185,129,0.3)]"
            }`}
          >
            {hasOngoingWorkout && (
              <span className="absolute -inset-1 rounded-full bg-amber-400/25 animate-ping pointer-events-none" />
            )}
            <center.Icon
              className={
                hasOngoingWorkout ? "w-5 h-5 fill-black stroke-none ml-0.5" : "w-6 h-6 stroke-[2.75]"
              }
            />
          </span>
          <span
            className={`text-[11px] mt-1 font-black leading-none py-0.5 whitespace-nowrap ${
              hasOngoingWorkout ? "text-amber-300" : isInActiveWorkout ? "text-emerald-400" : "text-gray-300"
            }`}
          >
            {center.label}
          </span>
        </Link>

        <NavItem href="/analytics" label="訓練分析" icon={TrendingUp} active={pathname === "/analytics"} />
        <NavItem
          href="/settings"
          label={isExercises ? "動作庫" : "設定"}
          icon={Settings}
          active={pathname === "/settings" || isExercises}
        />
      </div>
    </nav>
  );
}
