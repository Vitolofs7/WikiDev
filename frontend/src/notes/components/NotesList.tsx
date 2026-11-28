"use client";

import type { Note } from "@/notes/services/notes.service";
import {
  formatRelativeDate,
  getNoteExcerpt,
  getNoteLessonMeta,
  noteHasCode,
} from "@/notes/utils/note-formatters";
import { cn } from "@/shared/utils/cn";
import { BookOpen, Code2, FileText, ImageIcon, Pin } from "lucide-react";

interface Props {
  notes: Note[];
  selectedId: number | null;
  onSelect: (note: Note) => void;
  emptyLabel?: string;
}

export function NotesList({
  notes,
  selectedId,
  onSelect,
  emptyLabel = "No hay notas",
}: Props) {
  if (notes.length === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center px-4 text-center text-(--text-muted)">
        <FileText className="mb-2 h-7 w-7 opacity-60" aria-hidden="true" />
        <p className="text-xs leading-5">{emptyLabel}</p>
      </div>
    );
  }

  return (
    <ul className="space-y-1 px-2.5">
      {notes.map((note) => {
        const isSelected = selectedId === note.id;
        const lesson = getNoteLessonMeta(note.doc_slug);
        const excerpt = getNoteExcerpt(note.content, 68);
        const hasCode = noteHasCode(note.content);

        return (
          <li key={note.id}>
            <button
              type="button"
              onClick={() => onSelect(note)}
              aria-current={isSelected ? "true" : undefined}
              className={cn(
                "w-full rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)",
                isSelected
                  ? "border-(--accent)/40 bg-(--accent-soft)"
                  : "border-transparent hover:bg-(--bg-3)",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <p
                  className={cn(
                    "truncate text-sm font-medium",
                    isSelected ? "text-(--text)" : "text-(--text-secondary)",
                  )}
                >
                  {note.title || "Sin título"}
                </p>
                <div className="flex shrink-0 items-center gap-1.5 text-(--text-muted)">
                  {note.is_pinned && (
                    <Pin
                      className="h-3.5 w-3.5 text-(--accent-light)"
                      aria-label="Nota fijada"
                    />
                  )}
                  {hasCode && (
                    <Code2
                      className="h-3.5 w-3.5"
                      aria-label="Contiene código"
                    />
                  )}
                  {note.images.length > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-xs tabular-nums">
                      <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      {note.images.length}
                    </span>
                  )}
                </div>
              </div>

              <p className="mt-0.5 truncate text-xs text-(--text-muted)">
                {excerpt || "Sin contenido"}
              </p>

              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[11px] tabular-nums text-(--text-muted)">
                  {formatRelativeDate(note.updated_at)}
                </span>
                {lesson && (
                  <span className="inline-flex max-w-[10.5rem] items-center gap-1 truncate rounded-md bg-(--accent-soft) px-1.5 py-0.5 text-[11px] text-(--accent-light)">
                    <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{lesson.title}</span>
                  </span>
                )}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
