"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckSquare,
  Code2,
  FileText,
  ImageIcon,
  Pin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { DeleteNoteModal } from "@/notes/components/DeleteNoteModal";
import { notesApi, type Note } from "@/notes/services/notes.service";
import {
  NOTE_TEMPLATES,
  formatRelativeDate,
  getNoteExcerpt,
  getNoteLessonMeta,
  noteHasCode,
  type NoteFilter,
  type NoteSort,
  type NoteTemplate,
} from "@/notes/utils/note-formatters";
import { cn } from "@/shared/utils/cn";

interface Props {
  allNotes: Note[];
  visibleNotes: Note[];
  loading: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  filter: NoteFilter;
  sort: NoteSort;
  onFilterChange: (filter: NoteFilter) => void;
  onSortChange: (sort: NoteSort) => void;
  onResetFilters: () => void;
  onSelectNote: (note: Note) => void;
  onCreateBlank: () => void;
  onCreateFromTemplate: (template: NoteTemplate) => void;
  onTogglePin: (note: Note) => Promise<void>;
  onDeleteNote: (id: number) => Promise<void>;
}

const TEMPLATE_ICONS: Record<NoteTemplate["id"], typeof BookOpen> = {
  "lesson-summary": BookOpen,
  "code-snippet": Code2,
  checklist: CheckSquare,
};

export function NotesHome({
  allNotes,
  visibleNotes,
  loading,
  search,
  onSearchChange,
  filter,
  sort,
  onFilterChange,
  onSortChange,
  onResetFilters,
  onSelectNote,
  onCreateBlank,
  onCreateFromTemplate,
  onTogglePin,
  onDeleteNote,
}: Props) {
  const [noteToDelete, setNoteToDelete] = useState<Note | null>(null);

  const pinnedCount = allNotes.filter((n) => Boolean(n.is_pinned)).length;
  const lessonsCount = allNotes.filter((n) => Boolean(n.doc_slug)).length;
  const personalCount = allNotes.length - lessonsCount;
  const imagesNotesCount = allNotes.filter((n) => n.images.length > 0).length;
  const totalImagesCount = allNotes.reduce(
    (sum, n) => sum + n.images.length,
    0,
  );

  const latestNote =
    allNotes.length > 0
      ? [...allNotes].sort(
          (a, b) =>
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
        )[0]
      : null;

  const summaryParts = [
    `${allNotes.length} ${allNotes.length === 1 ? "nota" : "notas"}`,
    ...(pinnedCount > 0
      ? [`${pinnedCount} ${pinnedCount === 1 ? "fijada" : "fijadas"}`]
      : []),
    ...(lessonsCount > 0
      ? [
          `${lessonsCount} ${lessonsCount === 1 ? "vinculada a lección" : "vinculadas a lecciones"}`,
        ]
      : []),
    ...(totalImagesCount > 0
      ? [
          `${totalImagesCount} ${totalImagesCount === 1 ? "imagen" : "imágenes"}`,
        ]
      : []),
  ];

  const filterOptions: { id: NoteFilter; label: string; count: number }[] = [
    { id: "all", label: "Todas", count: allNotes.length },
    ...(pinnedCount > 0
      ? [{ id: "pinned" as const, label: "Fijadas", count: pinnedCount }]
      : []),
    { id: "lessons", label: "De lecciones", count: lessonsCount },
    { id: "personal", label: "Personales", count: personalCount },
    { id: "images", label: "Con imágenes", count: imagesNotesCount },
  ];

  const hasActiveFilter = filter !== "all" || search.trim().length > 0;

  return (
    <div className="min-h-[calc(100vh-var(--navbar-h))] bg-(--bg)">
      <div className="mx-auto w-full max-w-6xl px-6 py-9 sm:px-10 sm:py-12">
        {/* Cabecera principal */}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-(--border) pb-6">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold tracking-[-0.03em] text-(--text) sm:text-4xl">
              Tu cuaderno de apuntes
            </h1>
            <p className="mt-2 text-sm tabular-nums text-(--text-secondary)">
              {loading
                ? "Cargando tus apuntes…"
                : allNotes.length > 0
                  ? summaryParts.join(" · ")
                  : "Guarda resúmenes, fragmentos de código e imágenes mientras estudias."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {latestNote && (
              <button
                type="button"
                onClick={() => onSelectNote(latestNote)}
                className="inline-flex h-10 max-w-64 items-center gap-2 rounded-lg border border-(--border) bg-(--bg-2) px-3.5 text-sm font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:bg-(--bg-3) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                title={`Continuar editando "${latestNote.title || "Sin título"}"`}
              >
                <span className="truncate">
                  Continuar: {latestNote.title || "Sin título"}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-(--accent-light)" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={onCreateBlank}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-(--accent) px-4 text-sm font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nueva nota
            </button>
          </div>
        </header>

        {/* Plantillas rápidas de 1 clic */}
        <section
          aria-label="Plantillas rápidas"
          className="mt-5 flex flex-wrap items-center gap-2"
        >
          <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-medium text-(--text-muted)">
            <Sparkles className="h-3.5 w-3.5 text-(--accent-light)" aria-hidden="true" />
            Empezar rápido:
          </span>
          {NOTE_TEMPLATES.map((tpl) => {
            const Icon = TEMPLATE_ICONS[tpl.id];
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onCreateFromTemplate(tpl)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--border) bg-(--bg-2) px-3 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--accent)/45 hover:bg-(--accent-soft) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
              >
                <Icon className="h-3.5 w-3.5 text-(--accent-light)" aria-hidden="true" />
                {tpl.label}
              </button>
            );
          })}
        </section>

        {/* Barra unificada: buscador, filtros y orden */}
        {!loading && (allNotes.length > 0 || search.trim().length > 0) && (
          <div className="mt-7 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-0 flex-1 sm:max-w-sm">
                <Search
                  aria-hidden="true"
                  className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-(--text-muted)"
                />
                <input
                  value={search}
                  autoComplete="off"
                  onChange={(e) => onSearchChange(e.target.value)}
                  maxLength={200}
                  aria-label="Buscar notas"
                  placeholder="Buscar por título o contenido…"
                  className="h-9 w-full rounded-xl border border-(--border) bg-(--bg-2) pl-10 pr-9 text-sm text-(--text) outline-none transition-colors placeholder:text-(--text-muted) focus:border-(--accent)/60"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => onSearchChange("")}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-(--text-muted) hover:text-(--text)"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-(--text-muted)">
                <span>Ordenar:</span>
                <select
                  value={sort}
                  onChange={(e) => onSortChange(e.target.value as NoteSort)}
                  aria-label="Ordenar notas"
                  className="h-9 rounded-lg border border-(--border) bg-(--bg-2) px-2.5 text-xs font-medium text-(--text-secondary) outline-none transition-colors hover:border-(--border-hover) focus:border-(--accent)/60"
                >
                  <option value="recent">Más recientes</option>
                  <option value="oldest">Más antiguas</option>
                  <option value="title">Título (A–Z)</option>
                </select>
              </label>
            </div>

            <div
              role="tablist"
              aria-label="Filtrar apuntes"
              className="flex flex-wrap items-center gap-1.5"
            >
              {filterOptions.map((opt) => {
                const active = filter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onFilterChange(opt.id)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)",
                      active
                        ? "border-(--accent)/45 bg-(--accent-soft) text-(--text)"
                        : "border-transparent bg-(--bg-2) text-(--text-secondary) hover:border-(--border) hover:text-(--text)",
                    )}
                  >
                    {opt.label}
                    <span
                      className={cn(
                        "font-mono text-[11px] tabular-nums",
                        active ? "text-(--accent-light)" : "text-(--text-muted)",
                      )}
                    >
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Contenido principal: esqueletos / vacío / grid */}
        <div className="mt-6">
          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="h-44 animate-pulse rounded-xl border border-(--border) bg-(--bg-2) p-5"
                >
                  <div className="h-4 w-2/3 rounded bg-(--bg-3)" />
                  <div className="mt-4 space-y-2">
                    <div className="h-3 w-full rounded bg-(--bg-3)/70" />
                    <div className="h-3 w-5/6 rounded bg-(--bg-3)/70" />
                  </div>
                  <div className="mt-10 h-3 w-1/3 rounded bg-(--bg-3)/60" />
                </div>
              ))}
            </div>
          ) : allNotes.length === 0 && !search.trim() ? (
            <div className="rounded-2xl border border-(--border) bg-(--bg-2) px-6 py-12 text-center sm:px-10">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-light)">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="font-display text-xl font-semibold text-(--text)">
                Aún no tienes apuntes guardados
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-(--text-secondary)">
                Crea tu primera nota desde cero, usa una plantilla rápida o
                pulsa{" "}
                <kbd
                  translate="no"
                  className="rounded border border-(--border) bg-(--bg) px-1.5 py-0.5 font-mono text-[11px] text-(--text)"
                >
                  Alt+N
                </kbd>{" "}
                dentro de cualquier lección para tomar apuntes vinculados.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onCreateBlank}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-(--accent) px-5 text-sm font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Crear mi primera nota
                </button>
                <Link
                  href="/docs"
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-(--border) bg-(--bg) px-4 text-sm font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                >
                  <BookOpen className="h-4 w-4 text-(--accent-light)" aria-hidden="true" />
                  Explorar documentación
                </Link>
              </div>
            </div>
          ) : visibleNotes.length === 0 ? (
            <div className="rounded-2xl border border-(--border) bg-(--bg-2) px-6 py-12 text-center">
              <p className="font-display text-lg font-semibold text-(--text)">
                Ninguna nota coincide con tu filtro
              </p>
              <p className="mt-1.5 text-sm text-(--text-secondary)">
                {search.trim()
                  ? `No encontramos resultados para «${search.trim()}».`
                  : "No hay apuntes en esta categoría todavía."}
              </p>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="mt-5 inline-flex h-9 items-center rounded-lg border border-(--border) bg-(--bg) px-4 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                >
                  Mostrar todas las notas
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visibleNotes.map((note) => {
                const lesson = getNoteLessonMeta(note.doc_slug);
                const excerpt = getNoteExcerpt(note.content, 145);
                const hasCode = noteHasCode(note.content);
                const coverImage = note.images[0] ?? null;

                return (
                  <article
                    key={note.id}
                    className={cn(
                      "group relative flex flex-col rounded-xl border bg-(--bg-2) transition-colors hover:border-(--border-hover) hover:bg-(--bg-3)/55",
                      note.is_pinned
                        ? "border-(--accent)/35"
                        : "border-(--border)",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectNote(note)}
                      className="flex flex-1 flex-col p-5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                    >
                      {coverImage && (
                        <div className="relative mb-3.5 h-32 w-full overflow-hidden rounded-lg border border-(--border) bg-(--bg-code)">
                          <Image
                            src={notesApi.getImageUrl(coverImage.filename)}
                            alt={coverImage.original_name}
                            fill
                            sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                            className="object-cover"
                            unoptimized
                          />
                          {note.images.length > 1 && (
                            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-(--bg)/85 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-(--text)">
                              <ImageIcon className="h-3 w-3" aria-hidden="true" />
                              +{note.images.length - 1}
                            </span>
                          )}
                        </div>
                      )}

                      <h2 className="pr-16 font-display text-base font-semibold leading-snug text-(--text) line-clamp-1">
                        {note.title || "Sin título"}
                      </h2>

                      <p
                        className={cn(
                          "mt-2 flex-1 text-sm leading-6 line-clamp-3",
                          excerpt
                            ? "text-(--text-secondary)"
                            : "italic text-(--text-muted)",
                        )}
                      >
                        {excerpt || "Sin contenido todavía"}
                      </p>
                    </button>

                    {/* Acciones rápidas: fijar y eliminar */}
                    <div className="absolute right-3 top-3 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void onTogglePin(note)}
                        aria-pressed={Boolean(note.is_pinned)}
                        aria-label={
                          note.is_pinned
                            ? `Desfijar "${note.title || "Sin título"}"`
                            : `Fijar "${note.title || "Sin título"}"`
                        }
                        title={note.is_pinned ? "Desfijar nota" : "Fijar nota"}
                        className={cn(
                          "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)",
                          note.is_pinned
                            ? "bg-(--accent-soft) text-(--accent-light) opacity-100 hover:text-(--text)"
                            : "text-(--text-muted) opacity-100 hover:bg-(--bg-3) hover:text-(--accent-light) sm:opacity-0 sm:group-hover:opacity-100",
                        )}
                      >
                        <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setNoteToDelete(note)}
                        aria-label={`Eliminar "${note.title || "Sin título"}"`}
                        title="Eliminar nota"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-(--text-muted) opacity-100 transition-colors hover:bg-(--error)/12 hover:text-(--error) focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light) sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Pie de tarjeta: metadatos y vínculo a lección */}
                    <div className="flex items-center justify-between gap-2 border-t border-(--border) px-5 py-3">
                      <div className="flex min-w-0 items-center gap-2 text-xs text-(--text-muted)">
                        <span className="truncate tabular-nums">
                          {formatRelativeDate(note.updated_at)}
                        </span>
                        {hasCode && (
                          <span
                            title="Contiene bloque de código"
                            className="inline-flex shrink-0 items-center gap-1 rounded bg-(--bg-3) px-1.5 py-0.5 font-mono text-[10.5px] text-(--text-secondary)"
                          >
                            <Code2 className="h-3 w-3" aria-hidden="true" />
                            código
                          </span>
                        )}
                      </div>

                      {lesson && (
                        <Link
                          href={lesson.href}
                          title={`Ir a la lección: ${lesson.area} · ${lesson.title}`}
                          className="inline-flex max-w-44 shrink-0 items-center gap-1 truncate rounded-md bg-(--accent-soft) px-2 py-0.5 text-[11px] font-medium text-(--accent-light) transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                        >
                          <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{lesson.title}</span>
                          <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {noteToDelete && (
        <DeleteNoteModal
          onConfirm={async () => {
            const id = noteToDelete.id;
            setNoteToDelete(null);
            await onDeleteNote(id);
          }}
          onCancel={() => setNoteToDelete(null)}
        />
      )}
    </div>
  );
}
