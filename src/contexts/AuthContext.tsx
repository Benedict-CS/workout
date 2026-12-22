"use client";

import React, { createContext, useContext, useEffect, useState, useTransition } from "react";
import { clearCloudMemoryCache } from "@/lib/db/cloud";

interface AuthContextType {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: string | null;
  login: (
    username: string,
    password: string,
    remember?: boolean
  ) => Promise<{ success: boolean; error?: string }>;
  /** 伺服器確認登出才回傳 true；失敗時維持登入狀態 */
  logout: () => Promise<boolean>;
}

const LEGACY_STORAGE_KEYS = ["workout_auth_user", "workout_auth_token", "workout_auth_remember"];
const AUTH_HINT_KEY = "workout_auth_ok_v1";
// 弱訊號時驗證請求可能一直掛著，逾時就先顯示登入畫面，不卡在載入中
const AUTH_CHECK_TIMEOUT_MS = 12_000;

function clearLegacyAuthStorage() {
  try {
    for (const k of LEGACY_STORAGE_KEYS) {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    }
  } catch {
    // 忽略無痕模式等儲存錯誤
  }
}

function setAuthHint(ok: boolean, userName?: string | null) {
  try {
    if (ok) {
      localStorage.setItem(AUTH_HINT_KEY, "1");
      if (userName) localStorage.setItem("workout_auth_hint_user", userName);
    } else {
      localStorage.removeItem(AUTH_HINT_KEY);
      localStorage.removeItem("workout_auth_hint_user");
    }
  } catch {}
}

const AuthContext = createContext<AuthContextType>({
  isAuthenticated: false,
  isLoading: true,
  user: null,
  login: async () => ({ success: false }),
  logout: async () => false,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [user, setUser] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [, startTransition] = useTransition();

  // 初始化向伺服器驗證 HttpOnly session cookie (有既有登入提示時先並發渲染頁面，避免串行等待)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUTH_CHECK_TIMEOUT_MS);
    clearLegacyAuthStorage();

    try {
      if (localStorage.getItem(AUTH_HINT_KEY) === "1") {
        setUser(localStorage.getItem("workout_auth_hint_user") || "Benedict");
        setIsAuthenticated(true);
        setIsLoading(false);
      }
    } catch {}

    (async () => {
      try {
        const res = await fetch("/api/auth/me", {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });
        if (res.status === 401) {
          if (!cancelled) {
            setAuthHint(false);
            setUser(null);
            setIsAuthenticated(false);
          }
          return;
        }
        if (!res.ok) throw new Error(`Auth check failed (HTTP ${res.status})`);
        const data = await res.json();
        if (!cancelled) {
          if (data?.authenticated && data?.user) {
            setAuthHint(true, data.user);
            setUser(data.user);
            setIsAuthenticated(true);
          } else if (data?.authenticated === false) {
            setAuthHint(false);
            setUser(null);
            setIsAuthenticated(false);
          }
        }
      } catch {
        if (!cancelled) {
          let hasHint = false;
          try {
            hasHint = localStorage.getItem(AUTH_HINT_KEY) === "1";
          } catch {}
          if (!hasHint) {
            setUser(null);
            setIsAuthenticated(false);
          }
        }
      } finally {
        clearTimeout(timer);
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    const handleUnauthorized = () => {
      if (cancelled) return;
      clearLegacyAuthStorage();
      clearCloudMemoryCache();
      setAuthHint(false);
      startTransition(() => {
        setUser(null);
        setIsAuthenticated(false);
        setIsLoading(false);
      });
    };
    window.addEventListener("workout:unauthorized", handleUnauthorized);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("workout:unauthorized", handleUnauthorized);
    };
  }, []);

  const login = async (usernameInput: string, passwordInput: string, remember = true) => {
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          username: usernameInput,
          password: passwordInput,
          remember,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        const throttled = res.status === 429 || (res.status === 403 && !data?.error);
        return {
          success: false,
          error:
            data?.error ||
            (throttled ? "登入嘗試次數過多，請稍後再試" : "登入失敗，請確認帳號與密碼"),
        };
      }

      clearLegacyAuthStorage();
      clearCloudMemoryCache();
      setAuthHint(true, data.user || "Benedict");
      startTransition(() => {
        setUser(data.user || "Benedict");
        setIsAuthenticated(true);
      });

      return { success: true };
    } catch {
      return {
        success: false,
        error: "無法連線至驗證伺服器，請稍後再試",
      };
    }
  };

  const logout = async () => {
    // 登入憑證是 HttpOnly cookie，只有伺服器能清除：請求失敗時不可假裝已登出，
    // 否則重新整理就會自動登入回來
    try {
      const res = await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
      if (!res.ok) return false;
    } catch {
      return false;
    }

    clearLegacyAuthStorage();
    clearCloudMemoryCache();
    setAuthHint(false);
    startTransition(() => {
      setUser(null);
      setIsAuthenticated(false);
    });
    return true;
  };

  return (
    <AuthContext.Provider value={{ isAuthenticated, isLoading, user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
