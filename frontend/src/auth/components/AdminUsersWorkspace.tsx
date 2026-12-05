"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "@/auth/context/AuthProvider";
import {
  adminUsersApi,
  type AdminUserItem,
  type AdminUsersCounts,
} from "@/auth/services/auth.service";
import { ModalShell } from "@/shared/components/ModalShell";
import { cn } from "@/shared/utils/cn";

type UserFilter = "all" | "pending" | "active" | "disabled";

interface ConfirmRemovalState {
  user: AdminUserItem;
  kind: "reject" | "delete";
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)";

const EMPTY_COUNTS: AdminUsersCounts = {
  total: 0,
  pending: 0,
  active: 0,
  disabled: 0,
};

function computeCounts(items: AdminUserItem[]): AdminUsersCounts {
  let pending = 0;
  let active = 0;
  let disabled = 0;

  for (const item of items) {
    if (item.approval_status === "pending") {
      pending += 1;
    } else if (item.is_active) {
      active += 1;
    } else {
      disabled += 1;
    }
  }

  return {
    total: items.length,
    pending,
    active,
    disabled,
  };
}

function formatCreatedAt(raw: string): string {
  const normalized =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw) &&
    !/[zZ]|[+-]\d{2}:\d{2}$/.test(raw)
      ? `${raw}Z`
      : raw;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getStatusBadge(user: AdminUserItem): {
  label: string;
  className: string;
} {
  if (user.role === "admin") {
    return {
      label: "Propietario",
      className: "bg-(--accent-soft) text-(--accent-light)",
    };
  }
  if (user.approval_status === "pending") {
    return {
      label: "Pendiente",
      className: "bg-(--warning)/15 text-(--warning)",
    };
  }
  if (user.is_active) {
    return {
      label: "Activo",
      className: "bg-(--success)/15 text-(--success)",
    };
  }
  return {
    label: "Desactivado",
    className: "bg-(--bg-3) text-(--text-muted)",
  };
}

export function AdminUsersWorkspace() {
  const { user, isAdmin, loading: authLoading, refreshPendingCount } =
    useAuth();

  const [{ users, counts }, setDirectory] = useState<{
    users: AdminUserItem[];
    counts: AdminUsersCounts;
  }>({
    users: [],
    counts: EMPTY_COUNTS,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");
  const [busyIds, setBusyIds] = useState<Set<number>>(() => new Set());
  const [confirmRemoval, setConfirmRemoval] =
    useState<ConfirmRemovalState | null>(null);

  const userChangedTabRef = useRef(false);
  const didInitialTabSelectRef = useRef(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (authLoading || !isAdmin) return;
    let active = true;

    adminUsersApi
      .list()
      .then((data) => {
        if (!active) return;
        setDirectory({ users: data.users, counts: data.counts });
        setError(null);
        if (!didInitialTabSelectRef.current) {
          didInitialTabSelectRef.current = true;
          if (!userChangedTabRef.current) {
            setFilter(data.counts.pending > 0 ? "pending" : "all");
          }
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "No se pudieron cargar los usuarios",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authLoading, isAdmin, user?.id]);

  const markBusy = (userId: number, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) {
        next.add(userId);
      } else {
        next.delete(userId);
      }
      return next;
    });
  };

  const applyUpdatedUsers = (
    updater: (prev: AdminUserItem[]) => AdminUserItem[],
  ) => {
    setDirectory((prev) => {
      const nextUsers = updater(prev.users);
      return {
        users: nextUsers,
        counts: computeCounts(nextUsers),
      };
    });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const data = await adminUsersApi.list();
      setDirectory({ users: data.users, counts: data.counts });
      if (!didInitialTabSelectRef.current) {
        didInitialTabSelectRef.current = true;
        if (!userChangedTabRef.current) {
          setFilter(data.counts.pending > 0 ? "pending" : "all");
        }
      }
      await refreshPendingCount();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar los usuarios",
      );
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  };

  const handleApprove = async (target: AdminUserItem) => {
    setError(null);
    markBusy(target.id, true);
    try {
      const updated = await adminUsersApi.approve(target.id);
      applyUpdatedUsers((prev) =>
        prev.map((u) => (u.id === target.id ? updated : u)),
      );
      await refreshPendingCount();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo aprobar la solicitud",
      );
    } finally {
      markBusy(target.id, false);
    }
  };

  const handleToggleStatus = async (target: AdminUserItem) => {
    setError(null);
    markBusy(target.id, true);
    try {
      const updated = await adminUsersApi.setStatus(
        target.id,
        !target.is_active,
      );
      applyUpdatedUsers((prev) =>
        prev.map((u) => (u.id === target.id ? updated : u)),
      );
      await refreshPendingCount();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar el estado del usuario",
      );
    } finally {
      markBusy(target.id, false);
    }
  };

  const handleConfirmRemoval = async () => {
    if (!confirmRemoval) return;
    const { user: target, kind } = confirmRemoval;
    setError(null);
    markBusy(target.id, true);
    try {
      await adminUsersApi.remove(target.id);
      applyUpdatedUsers((prev) => prev.filter((u) => u.id !== target.id));
      setConfirmRemoval(null);
      await refreshPendingCount();
    } catch (err) {
      setConfirmRemoval(null);
      setError(
        err instanceof Error
          ? err.message
          : kind === "reject"
            ? "No se pudo rechazar la solicitud"
            : "No se pudo eliminar el usuario",
      );
    } finally {
      markBusy(target.id, false);
    }
  };

  const filterTabs: { id: UserFilter; label: string; count: number }[] = [
    { id: "all", label: "Todos", count: counts.total },
    { id: "pending", label: "Pendientes", count: counts.pending },
    { id: "active", label: "Activos", count: counts.active },
    { id: "disabled", label: "Desactivados", count: counts.disabled },
  ];

  const handleSelectTab = (next: UserFilter) => {
    userChangedTabRef.current = true;
    setFilter(next);
  };

  const handleResetFilters = () => {
    userChangedTabRef.current = true;
    setFilter("all");
    setSearch("");
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (
      e.key !== "ArrowLeft" &&
      e.key !== "ArrowRight" &&
      e.key !== "Home" &&
      e.key !== "End"
    ) {
      return;
    }
    e.preventDefault();
    let nextIndex = index;
    if (e.key === "ArrowRight") {
      nextIndex = (index + 1) % filterTabs.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (index - 1 + filterTabs.length) % filterTabs.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = filterTabs.length - 1;
    }
    handleSelectTab(filterTabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((item) => {
      if (filter === "pending" && item.approval_status !== "pending") {
        return false;
      }
      if (
        filter === "active" &&
        !(item.approval_status === "approved" && item.is_active)
      ) {
        return false;
      }
      if (
        filter === "disabled" &&
        !(item.approval_status === "approved" && !item.is_active)
      ) {
        return false;
      }
      if (query.length > 0) {
        const matchesUsername = item.username.toLowerCase().includes(query);
        const matchesEmail = item.email.toLowerCase().includes(query);
        if (!matchesUsername && !matchesEmail) return false;
      }
      return true;
    });
  }, [users, filter, search]);

  if (authLoading) {
    return (
      <div className="flex min-h-[calc(100vh-var(--navbar-h))] items-center justify-center bg-(--bg) px-6">
        <div
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-3 rounded-xl border border-(--border) bg-(--bg-2) px-5 py-3.5 text-sm text-(--text-secondary)"
        >
          <Loader2
            aria-hidden="true"
            className="h-4 w-4 animate-spin text-(--accent-light)"
          />
          <span>Verificando permisos…</span>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-[calc(100vh-var(--navbar-h))] items-center justify-center bg-(--bg) px-6 py-12">
        <div className="w-full max-w-md rounded-2xl border border-(--border) bg-(--bg-2) p-8 text-center">
          <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-(--warning)/15 text-(--warning)">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-(--text)">
            Acceso restringido
          </h1>
          <p className="mt-2 text-sm leading-6 text-(--text-secondary)">
            Esta sección solo está disponible para el administrador.
          </p>
          <div className="mt-6">
            <Link
              href="/"
              className={`inline-flex h-10 items-center justify-center rounded-lg bg-(--accent) px-5 text-sm font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) ${FOCUS_RING}`}
            >
              Volver al inicio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const summaryText = loading
    ? "Cargando cuentas…"
    : `${counts.total} ${counts.total === 1 ? "cuenta" : "cuentas"} · ${counts.pending} ${counts.pending === 1 ? "pendiente" : "pendientes"} · ${counts.active} ${counts.active === 1 ? "activa" : "activas"}`;

  const hasActiveFilter = filter !== "all" || search.trim().length > 0;
  const isConfirmBusy = confirmRemoval
    ? busyIds.has(confirmRemoval.user.id)
    : false;

  return (
    <div className="min-h-[calc(100vh-var(--navbar-h))] bg-(--bg)">
      <div className="mx-auto w-full max-w-5xl px-6 py-9 sm:px-10 sm:py-12">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-(--border) pb-6">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold tracking-[-0.03em] text-(--text) sm:text-4xl">
              Gestión de usuarios
            </h1>
            <p className="mt-2 text-sm tabular-nums text-(--text-secondary)">
              {summaryText}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
            className={`inline-flex h-10 items-center gap-2 rounded-lg border border-(--border) bg-(--bg-2) px-3.5 text-sm font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:bg-(--bg-3) hover:text-(--text) disabled:opacity-50 ${FOCUS_RING}`}
          >
            <RefreshCw
              aria-hidden="true"
              className={cn(
                "h-4 w-4 text-(--accent-light)",
                (loading || refreshing) && "animate-spin",
              )}
            />
            Actualizar
          </button>
        </header>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-(--text-muted)"
            />
            <input
              type="text"
              value={search}
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar por usuario o correo"
              placeholder="Buscar por usuario o correo…"
              className={`h-9 w-full rounded-xl border border-(--border) bg-(--bg-2) pl-10 pr-9 text-sm text-(--text) transition-colors placeholder:text-(--text-muted) focus:border-(--accent)/70 ${FOCUS_RING}`}
            />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Limpiar búsqueda"
                className={`absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-(--text-muted) transition-colors hover:text-(--text) ${FOCUS_RING}`}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filtrar usuarios"
            className="flex flex-wrap items-center gap-1.5"
          >
            {filterTabs.map((tab, idx) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => handleSelectTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors",
                    FOCUS_RING,
                    active
                      ? "border-(--accent)/45 bg-(--accent-soft) text-(--text)"
                      : "border-transparent bg-(--bg-2) text-(--text-secondary) hover:border-(--border) hover:text-(--text)",
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      active ? "text-(--accent-light)" : "text-(--text-muted)",
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start justify-between gap-3 rounded-xl border border-(--error)/30 bg-(--error)/10 px-4 py-3 text-sm text-(--error)"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Cerrar aviso de error"
              className={`shrink-0 rounded-md p-0.5 text-(--error)/80 transition-colors hover:text-(--error) ${FOCUS_RING}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="mt-6">
          {loading ? (
            <div
              role="status"
              aria-label="Cargando lista de usuarios"
              className="divide-y divide-(--border) rounded-2xl border border-(--border) bg-(--bg-2)"
            >
              {Array.from({ length: 4 }, (_, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="flex animate-pulse flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="h-4 w-32 rounded bg-(--bg-3)" />
                      <div className="h-5 w-20 rounded-md bg-(--bg-3)/80" />
                    </div>
                    <div className="h-3.5 w-64 max-w-full rounded bg-(--bg-3)/70" />
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-24 rounded-lg bg-(--bg-3)" />
                    <div className="h-8 w-20 rounded-lg bg-(--bg-3)/70" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="rounded-2xl border border-(--border) bg-(--bg-2) px-6 py-12 text-center">
              <p className="font-display text-lg font-semibold text-(--text)">
                {search.trim().length > 0
                  ? "Ningún usuario coincide con la búsqueda"
                  : filter === "pending"
                    ? "No hay solicitudes pendientes"
                    : filter === "disabled"
                      ? "No hay cuentas desactivadas"
                      : filter === "active"
                        ? "No hay cuentas activas"
                        : "No hay usuarios registrados"}
              </p>
              <p className="mt-1.5 text-sm text-(--text-secondary)">
                {search.trim().length > 0
                  ? `No se encontraron resultados para «${search.trim()}».`
                  : filter === "pending"
                    ? "Las nuevas solicitudes de acceso aparecerán aquí para su revisión."
                    : "Cambia el filtro para consultar el resto de cuentas."}
              </p>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className={`mt-5 inline-flex h-9 items-center rounded-lg border border-(--border) bg-(--bg) px-4 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) ${FOCUS_RING}`}
                >
                  Mostrar todos
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-(--border) rounded-2xl border border-(--border) bg-(--bg-2)">
              {filteredUsers.map((item) => {
                const badge = getStatusBadge(item);
                const isBusy = busyIds.has(item.id);
                const notesLabel = `${item.notes_count} ${
                  item.notes_count === 1 ? "nota" : "notas"
                }`;

                return (
                  <li
                    key={item.id}
                    className="flex flex-col gap-4 px-5 py-4 transition-colors hover:bg-(--bg-3)/35 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="truncate font-display text-base font-semibold text-(--text)">
                          {item.username}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium",
                            badge.className,
                          )}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-(--text-muted)">
                        <span className="break-all text-(--text-secondary)">
                          {item.email}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatCreatedAt(item.created_at)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{notesLabel}</span>
                      </div>
                    </div>

                    {item.role !== "admin" && (
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {item.approval_status === "pending" ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleApprove(item)}
                              className={`inline-flex h-8 items-center gap-1.5 rounded-lg bg-(--accent) px-3.5 text-xs font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) disabled:opacity-50 ${FOCUS_RING}`}
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Aprobar
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmRemoval({ user: item, kind: "reject" })
                              }
                              className="inline-flex h-8 items-center rounded-lg border border-(--error)/35 bg-(--error)/10 px-3 text-xs font-medium text-(--error) transition-colors hover:bg-(--error)/20 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--error)"
                            >
                              Rechazar
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(item)}
                              className={`inline-flex h-8 items-center rounded-lg border border-(--border) bg-(--bg) px-3 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:bg-(--bg-3) hover:text-(--text) disabled:opacity-50 ${FOCUS_RING}`}
                            >
                              {item.is_active ? "Desactivar" : "Reactivar"}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmRemoval({ user: item, kind: "delete" })
                              }
                              className="inline-flex h-8 items-center rounded-lg border border-(--error)/35 bg-(--error)/10 px-3 text-xs font-medium text-(--error) transition-colors hover:bg-(--error)/20 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--error)"
                            >
                              Eliminar
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <ModalShell
        open={confirmRemoval !== null}
        onClose={() => {
          if (!isConfirmBusy) setConfirmRemoval(null);
        }}
        labelledBy="admin-confirm-removal-title"
        maxWidthClass="max-w-md"
      >
        {confirmRemoval && (
          <>
            <div className="flex items-center gap-3.5 border-b border-(--border) px-6 py-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-(--error)/25 bg-(--error)/10 text-(--error)">
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="admin-confirm-removal-title"
                  className="font-display text-lg font-semibold text-(--text)"
                >
                  {confirmRemoval.kind === "reject"
                    ? "Rechazar solicitud"
                    : "Eliminar usuario"}
                </h2>
                <p className="mt-0.5 text-xs text-(--text-muted)">
                  Esta acción no se puede deshacer
                </p>
              </div>
            </div>

            <div className="px-6 py-5">
              {confirmRemoval.kind === "reject" ? (
                <p className="text-sm leading-6 text-(--text-secondary)">
                  ¿Seguro que quieres rechazar la solicitud de acceso de{" "}
                  <strong className="font-semibold text-(--text)">
                    {confirmRemoval.user.username}
                  </strong>{" "}
                  ({confirmRemoval.user.email})? Se eliminará el registro
                  pendiente.
                </p>
              ) : (
                <p className="text-sm leading-6 tabular-nums text-(--text-secondary)">
                  ¿Seguro que quieres eliminar la cuenta de{" "}
                  <strong className="font-semibold text-(--text)">
                    {confirmRemoval.user.username}
                  </strong>{" "}
                  ({confirmRemoval.user.email})? Se cerrarán sus sesiones activas
                  y se borrarán permanentemente{" "}
                  {confirmRemoval.user.notes_count === 0
                    ? "sus datos asociados"
                    : confirmRemoval.user.notes_count === 1
                      ? "su nota privada y adjuntos"
                      : `sus ${confirmRemoval.user.notes_count} notas privadas y adjuntos`}
                  .
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-(--border) px-6 py-4">
              <button
                type="button"
                disabled={isConfirmBusy}
                onClick={() => setConfirmRemoval(null)}
                className={`inline-flex h-9 items-center rounded-lg border border-(--border) bg-(--bg) px-4 text-sm font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) disabled:opacity-50 ${FOCUS_RING}`}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isConfirmBusy}
                onClick={() => void handleConfirmRemoval()}
                className="inline-flex h-9 items-center rounded-lg border border-(--error)/40 bg-(--error)/15 px-4 text-sm font-semibold text-(--error) transition-colors hover:bg-(--error)/25 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--error)"
              >
                {isConfirmBusy
                  ? "Procesando…"
                  : confirmRemoval.kind === "reject"
                    ? "Rechazar solicitud"
                    : "Eliminar usuario"}
              </button>
            </div>
          </>
        )}
      </ModalShell>
    </div>
  );
}
