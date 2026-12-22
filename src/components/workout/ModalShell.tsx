"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let openCount = 0;

// 訓練頁所有對話框共用外殼：焦點鎖定與還原、Escape 關閉、鎖住背景捲動、避開手機鍵盤
export interface ModalShellProps {
  /** 給螢幕閱讀器的對話框名稱 */
  label: string;
  onClose: () => void;
  /** 點背景是否關閉；有未儲存的修改時應關掉，避免單手誤觸遺失輸入 */
  closeOnBackdrop?: boolean;
  /** 內容卡片的邊框、寬度、內距 */
  panelClassName?: string;
  children: ReactNode;
}

export function ModalShell({
  label,
  onClose,
  closeOnBackdrop = true,
  panelClassName = "border border-[#262b3d] max-w-md p-5 space-y-4",
  children,
}: ModalShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const pressedBackdropRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const [keyboardInset, setKeyboardInset] = useState(0);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const panel = panelRef.current;
    const previous = document.activeElement as HTMLElement | null;
    if (panel && !panel.contains(previous)) panel.focus({ preventScroll: true });

    const root = document.documentElement;
    openCount += 1;
    if (openCount === 1) {
      const scrollbar = window.innerWidth - root.clientWidth;
      root.style.overflow = "hidden";
      if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.isComposing || !panel) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      openCount -= 1;
      if (openCount === 0) {
        root.style.overflow = "";
        root.style.paddingRight = "";
      }
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  // 手機鍵盤彈出時把對話框推到鍵盤上方，正在輸入的欄位與儲存鈕才不會被蓋住
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    function update() {
      const inset = Math.round(window.innerHeight - vv!.height - vv!.offsetTop);
      setKeyboardInset(vv!.scale === 1 && inset > 100 ? inset : 0);
    }
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain animate-in fade-in duration-200"
      style={keyboardInset ? { paddingBottom: keyboardInset + 12 } : undefined}
      onPointerDown={(e) => {
        pressedBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // 起點也在背景才算：避免在輸入框拖曳選字、放開時落在背景而誤關
        if (closeOnBackdrop && pressedBackdropRef.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`bg-[#12141c] rounded-2xl w-full max-h-[90dvh] overflow-y-auto overscroll-contain my-auto shadow-2xl outline-none ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
}

export function ModalCloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="關閉"
      className="w-11 h-11 -my-2 -mr-2.5 shrink-0 flex items-center justify-center rounded-xl text-gray-400 hover:text-white cursor-pointer"
    >
      <X className="w-5 h-5" />
    </button>
  );
}
