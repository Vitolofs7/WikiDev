"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  adminUsersApi,
  authApi,
  type AuthUser,
  type RegisterOutcome,
} from "../services/auth.service";
import { AuthModal } from "../components/AuthModal";

interface AuthContextValue {
  user: AuthUser | null;
  isAdmin: boolean;
  loading: boolean;
  pendingUsersCount: number;
  openAuthModal: (mode?: "login" | "register") => void;
  closeAuthModal: () => void;
  login: (identifier: string, password: string) => Promise<void>;
  register: (
    username: string,
    email: string,
    password: string,
  ) => Promise<RegisterOutcome>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshPendingCount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"login" | "register">("login");
  const [rawPendingUsersCount, setRawPendingUsersCount] = useState(0);

  const isAdmin = user?.role === "admin";
  const pendingUsersCount = isAdmin ? rawPendingUsersCount : 0;

  const refreshUser = useCallback(async () => {
    try {
      const data = await authApi.me();
      setUser(data?.user ?? null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshPendingCount = useCallback(async () => {
    if (!isAdmin) {
      setRawPendingUsersCount(0);
      return;
    }
    try {
      const count = await adminUsersApi.getPendingCount();
      setRawPendingUsersCount(count);
    } catch {
      // Mantiene el último valor conocido si falla puntualmente la consulta
    }
  }, [isAdmin]);

  useEffect(() => {
    let active = true;
    authApi
      .me()
      .then((data) => {
        if (active) setUser(data?.user ?? null);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    adminUsersApi
      .getPendingCount()
      .then((count) => {
        if (active) setRawPendingUsersCount(count);
      })
      .catch(() => {
        // Ignora errores transitorios al obtener el contador de pendientes
      });
    return () => {
      active = false;
    };
  }, [isAdmin, user?.id]);

  const openAuthModal = useCallback((mode: "login" | "register" = "login") => {
    setModalMode(mode);
    setModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setModalOpen(false);
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    const data = await authApi.login(identifier, password);
    setUser(data.user);
    setModalOpen(false);
  }, []);

  const register = useCallback(
    async (
      username: string,
      email: string,
      password: string,
    ): Promise<RegisterOutcome> => {
      const outcome = await authApi.register(username, email, password);
      if (outcome.status === "authenticated") {
        setUser(outcome.user);
        setModalOpen(false);
      }
      return outcome;
    },
    [],
  );

  const logout = useCallback(async () => {
    await authApi.logout();
    setUser(null);
    setRawPendingUsersCount(0);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin,
        loading,
        pendingUsersCount,
        openAuthModal,
        closeAuthModal,
        login,
        register,
        logout,
        refreshUser,
        refreshPendingCount,
      }}
    >
      {children}
      <AuthModal
        open={modalOpen}
        initialMode={modalMode}
        onClose={closeAuthModal}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth debe utilizarse dentro de AuthProvider");
  }
  return ctx;
}
