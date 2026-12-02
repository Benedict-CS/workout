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
  logout: () => Promise<void>;
}

const LEGACY_STORAGE_KEYS = ["workout_auth_user", "workout_auth_token", "workout_auth_remember"];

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

const AuthContext = createContext<AuthContextType>({
  isAuthenticated: false,
  isLoading: true,
  user: null,
  login: async () => ({ success: false }),
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [user, setUser] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [, startTransition] = useTransition();

  // 初始化向伺服器驗證 HttpOnly session cookie
  useEffect(() => {
    let cancelled = false;
    clearLegacyAuthStorage();

    (async () => {
      try {
        const res = await fetch("/api/auth/me", {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Auth check failed");
        const data = await res.json();
        if (!cancelled) {
          if (data?.authenticated && data?.user) {
            setUser(data.user);
            setIsAuthenticated(true);
          } else {
            setUser(null);
            setIsAuthenticated(false);
          }
        }
      } catch {
        if (!cancelled) {
          setUser(null);
          setIsAuthenticated(false);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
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
        return {
          success: false,
          error: data?.error || "登入失敗，請確認帳號與密碼",
        };
      }

      clearLegacyAuthStorage();
      clearCloudMemoryCache();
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
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // 忽略網路錯誤，仍清除前端狀態
    }

    clearLegacyAuthStorage();
    clearCloudMemoryCache();
    startTransition(() => {
      setUser(null);
      setIsAuthenticated(false);
    });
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
