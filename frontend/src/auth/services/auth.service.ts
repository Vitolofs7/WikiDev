const RAW_API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Resuelve la URL base del API manteniendo el mismo host loopback (`localhost` o
 * `127.0.0.1`) que la página actual para que las cookies `SameSite=Lax` sean
 * siempre same-site en desarrollo local.
 */
export function getApiBaseUrl(): string {
  if (typeof window === "undefined") return RAW_API_BASE_URL;
  try {
    const parsed = new URL(RAW_API_BASE_URL);
    const pageHost = window.location.hostname;
    if (
      LOOPBACK_HOSTS.has(parsed.hostname) &&
      LOOPBACK_HOSTS.has(pageHost) &&
      parsed.hostname !== pageHost
    ) {
      parsed.hostname = pageHost;
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    // Mantiene el valor configurado si no es una URL absoluta
  }
  return RAW_API_BASE_URL;
}

export const API_BASE_URL = RAW_API_BASE_URL;

export type UserRole = "admin" | "user";

export type ApprovalStatus = "pending" | "approved";

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  is_active?: boolean;
  approval_status?: ApprovalStatus;
  created_at: string;
}

export interface AuthResponse {
  status?: "authenticated";
  user: AuthUser;
  csrf_token: string;
}

export type RegisterOutcome =
  | { status: "authenticated"; user: AuthUser; csrf_token: string }
  | { status: "pending"; message: string };

export interface AdminUserItem {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  approval_status: ApprovalStatus;
  created_at: string;
  notes_count: number;
}

export interface AdminUsersCounts {
  total: number;
  pending: number;
  active: number;
  disabled: number;
}

export interface AdminUsersListResponse {
  counts: AdminUsersCounts;
  users: AdminUserItem[];
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let inMemoryCsrfToken = "";

export function setCsrfToken(token: string): void {
  inMemoryCsrfToken = token;
}

export function clearCsrfToken(): void {
  inMemoryCsrfToken = "";
}

export function getCsrfToken(): string {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("wikidev_csrf="));
  return match ? decodeURIComponent(match.split("=")[1] ?? "") : "";
}

export async function extractApiError(
  res: Response,
  fallback: string,
): Promise<ApiError> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string" && body.detail.trim()) {
      return new ApiError(body.detail, res.status);
    }
    if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
      return new ApiError(String(body.detail[0].msg), res.status);
    }
  } catch {
    // Respuesta no JSON
  }
  return new ApiError(fallback, res.status);
}

function buildCsrfHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  const csrf = getCsrfToken();
  return {
    ...(extra ?? {}),
    ...(csrf ? { "X-CSRF-Token": csrf } : {}),
  };
}

export const authApi = {
  me: async (): Promise<AuthResponse | null> => {
    const res = await fetch(`${getApiBaseUrl()}/api/auth/me`, {
      credentials: "include",
    });
    if (res.status === 401) {
      clearCsrfToken();
      return null;
    }
    if (!res.ok) {
      throw await extractApiError(res, "Error verificando sesión");
    }
    const data: AuthResponse = await res.json();
    setCsrfToken(data.csrf_token);
    return data;
  },

  login: async (identifier: string, password: string): Promise<AuthResponse> => {
    const res = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password }),
    });
    if (!res.ok) {
      throw await extractApiError(res, "No se pudo iniciar sesión");
    }
    const data: AuthResponse = await res.json();
    setCsrfToken(data.csrf_token);
    return data;
  },

  register: async (
    username: string,
    email: string,
    password: string,
  ): Promise<RegisterOutcome> => {
    const res = await fetch(`${getApiBaseUrl()}/api/auth/register`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, email, password }),
    });
    if (!res.ok) {
      throw await extractApiError(
        res,
        "No se pudo enviar la solicitud de acceso",
      );
    }
    const raw = (await res.json()) as
      | RegisterOutcome
      | { user: AuthUser; csrf_token: string };
    if ("status" in raw && raw.status === "pending") {
      return { status: "pending", message: raw.message };
    }
    const authData = raw as { user: AuthUser; csrf_token: string };
    setCsrfToken(authData.csrf_token);
    return {
      status: "authenticated",
      user: authData.user,
      csrf_token: authData.csrf_token,
    };
  },

  logout: async (): Promise<void> => {
    const res = await fetch(`${getApiBaseUrl()}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: buildCsrfHeaders(),
    });
    clearCsrfToken();
    if (!res.ok && res.status !== 401) {
      throw await extractApiError(res, "No se pudo cerrar la sesión");
    }
  },
};

export const adminUsersApi = {
  list: async (): Promise<AdminUsersListResponse> => {
    const res = await fetch(`${getApiBaseUrl()}/api/admin/users`, {
      credentials: "include",
    });
    if (!res.ok) {
      throw await extractApiError(res, "No se pudieron cargar los usuarios");
    }
    return res.json();
  },

  getPendingCount: async (): Promise<number> => {
    const res = await fetch(
      `${getApiBaseUrl()}/api/admin/users/pending-count`,
      {
        credentials: "include",
      },
    );
    if (!res.ok) {
      throw await extractApiError(
        res,
        "No se pudo consultar el total de solicitudes pendientes",
      );
    }
    const data: { pending: number } = await res.json();
    return Number(data.pending) || 0;
  },

  approve: async (userId: number): Promise<AdminUserItem> => {
    const res = await fetch(
      `${getApiBaseUrl()}/api/admin/users/${encodeURIComponent(String(userId))}/approve`,
      {
        method: "POST",
        credentials: "include",
        headers: buildCsrfHeaders(),
      },
    );
    if (!res.ok) {
      throw await extractApiError(res, "No se pudo aprobar la solicitud");
    }
    return res.json();
  },

  setStatus: async (
    userId: number,
    isActive: boolean,
  ): Promise<AdminUserItem> => {
    const res = await fetch(
      `${getApiBaseUrl()}/api/admin/users/${encodeURIComponent(String(userId))}/status`,
      {
        method: "POST",
        credentials: "include",
        headers: buildCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ is_active: isActive }),
      },
    );
    if (!res.ok) {
      throw await extractApiError(
        res,
        "No se pudo actualizar el estado del usuario",
      );
    }
    return res.json();
  },

  remove: async (userId: number): Promise<void> => {
    const res = await fetch(
      `${getApiBaseUrl()}/api/admin/users/${encodeURIComponent(String(userId))}`,
      {
        method: "DELETE",
        credentials: "include",
        headers: buildCsrfHeaders(),
      },
    );
    if (!res.ok) {
      throw await extractApiError(res, "No se pudo eliminar el usuario");
    }
  },
};
