import { getBreadcrumbs } from "@/documentation/utils/doc-navigation";
import type { Note } from "@/notes/services/notes.service";
import { docPath } from "@/shared/utils/routes";

export type NoteFilter = "all" | "pinned" | "lessons" | "personal" | "images";
export type NoteSort = "recent" | "oldest" | "title";

export interface NoteTemplate {
  id: "lesson-summary" | "code-snippet" | "checklist";
  label: string;
  title: string;
  content: string;
}

export const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: "lesson-summary",
    label: "Resumen de lección",
    title: "Resumen: ",
    content: [
      "Concepto clave:",
      "- ",
      "",
      "Ejemplo práctico:",
      "```python",
      "# escribe tu ejemplo aquí",
      "```",
      "",
      "Dudas o puntos a repasar:",
      "- ",
    ].join("\n"),
  },
  {
    id: "code-snippet",
    label: "Fragmento de código",
    title: "Snippet: ",
    content: [
      "```python",
      "# pega aquí el código",
      "```",
      "",
      "Cuándo usarlo:",
      "- ",
    ].join("\n"),
  },
  {
    id: "checklist",
    label: "Checklist de estudio",
    title: "Plan de estudio",
    content: [
      "- [ ] Repasar conceptos base",
      "- [ ] Resolver ejercicios prácticos",
      "- [ ] Anotar errores comunes",
    ].join("\n"),
  },
];

export interface NoteLessonMeta {
  area: string;
  title: string;
  href: string;
}

export function getNoteLessonMeta(
  docSlug?: string | null,
): NoteLessonMeta | null {
  if (!docSlug) return null;
  const crumbs = getBreadcrumbs(docSlug);
  const area = crumbs[0] ?? "Documentación";
  const title = crumbs[crumbs.length - 1] ?? docSlug;
  return {
    area,
    title,
    href: docPath(...docSlug.split("/")),
  };
}

export function noteHasCode(content: string): boolean {
  return /```[\s\S]*?```/.test(content);
}

export const WIKIDEV_IMG_PREFIX = "wikidev-img:";
export const SAFE_IMAGE_FILENAME_RE =
  /^[0-9a-fA-F-]{36}\.(jpg|jpeg|png|gif|webp)$/;

export function buildInlineImageMarkdown(image: {
  original_name: string;
  filename: string;
}): string {
  const safeAlt = (image.original_name || "imagen")
    .replace(/[\[\]\r\n]/g, "")
    .trim();
  return `![${safeAlt || "imagen"}](${WIKIDEV_IMG_PREFIX}${image.filename})`;
}

export function removeInlineImageMarkdown(
  content: string,
  filename: string,
): string {
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `\\n?!\\[[^\\]]*\\]\\(${WIKIDEV_IMG_PREFIX}${escaped}\\)\\n?`,
    "g",
  );
  return content.replace(re, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function getNoteExcerpt(content: string, maxLength = 150): string {
  if (!content.trim()) return "";

  const cleaned = content
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/```[a-zA-Z0-9_-]*\s*/g, "")
    .replace(/```/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength).trimEnd()}…`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);

  if (diffMin < 1) return "Ahora mismo";
  if (diffMin < 60) return `Hace ${diffMin} min`;

  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) {
    return `Hoy, ${date.toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) return "Ayer";

  const diffDays = Math.floor(diffMs / 86_400_000);
  if (diffDays > 0 && diffDays < 7) return `Hace ${diffDays} días`;

  return date.toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

export function filterAndSortNotes(
  notes: Note[],
  filter: NoteFilter,
  sort: NoteSort,
): Note[] {
  const filtered = notes.filter((note) => {
    if (filter === "pinned") return Boolean(note.is_pinned);
    if (filter === "lessons") return Boolean(note.doc_slug);
    if (filter === "personal") return !note.doc_slug;
    if (filter === "images") return note.images.length > 0;
    return true;
  });

  return [...filtered].sort((a, b) => {
    // Las notas fijadas siempre van primero (salvo cuando el usuario ordena alfabéticamente por título)
    if (sort !== "title") {
      const pinDiff = Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned));
      if (pinDiff !== 0) return pinDiff;
    }
    if (sort === "title") {
      return (a.title || "Sin título").localeCompare(
        b.title || "Sin título",
        "es",
        { sensitivity: "base" },
      );
    }
    const timeA = new Date(a.updated_at).getTime();
    const timeB = new Date(b.updated_at).getTime();
    return sort === "oldest" ? timeA - timeB : timeB - timeA;
  });
}

export function getNoteStats(content: string) {
  const trimmed = content.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
  return { words, chars: content.length, readingMinutes };
}

export function downloadNoteAsMarkdown(note: {
  title: string;
  content: string;
}) {
  const safeName = (note.title || "nota")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  const md = `# ${note.title || "Sin título"}\n\n${note.content}`;
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName || "nota"}.md`;
  a.click();
  URL.revokeObjectURL(url);
}
