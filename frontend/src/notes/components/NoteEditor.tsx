"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowLeft,
  ArrowUpRight,
  Bold,
  BookOpen,
  CheckSquare,
  Code,
  Columns2,
  Download,
  Eye,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  PanelLeft,
  Pencil,
  Pin,
  Quote,
  Strikethrough,
  Table,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import {
  Note,
  type NoteImage,
  notesApi,
} from "@/notes/services/notes.service";
import { DeleteNoteModal } from "@/notes/components/DeleteNoteModal";
import { NoteMarkdownPreview } from "@/notes/components/NoteMarkdownPreview";
import {
  WIKIDEV_IMG_PREFIX,
  buildInlineImageMarkdown,
  downloadNoteAsMarkdown,
  getNoteLessonMeta,
  getNoteStats,
  removeInlineImageMarkdown,
} from "@/notes/utils/note-formatters";
import { ModalShell } from "@/shared/components/ModalShell";
import { cn } from "@/shared/utils/cn";

type EditorMode = "write" | "split" | "preview";

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

interface Props {
  note: Note;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  onBack?: () => void;
  onUpdate: (
    id: number,
    data: { title?: string; content?: string; is_pinned?: boolean },
  ) => Promise<Note>;
  onDelete: (id: number) => Promise<void>;
  onUploadImage: (noteId: number, file: File) => Promise<Note>;
  onDeleteImage: (noteId: number, imageId: number) => Promise<void>;
}

export function NoteEditor({
  note,
  sidebarOpen,
  onToggleSidebar,
  onBack,
  onUpdate,
  onDelete,
  onUploadImage,
  onDeleteImage,
}: Props) {
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [mode, setMode] = useState<EditorMode>(() =>
    note.content.includes(WIKIDEV_IMG_PREFIX) &&
    typeof window !== "undefined" &&
    window.innerWidth >= 1024
      ? "split"
      : "write",
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<NoteImage | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ title: string; content: string } | null>(
    null,
  );
  const onUpdateRef = useRef(onUpdate);

  const lesson = useMemo(
    () => getNoteLessonMeta(note.doc_slug),
    [note.doc_slug],
  );
  const stats = useMemo(() => getNoteStats(content), [content]);
  // Solo mostramos imágenes legadas que aún no estén insertadas dentro del texto
  const unplacedImages = useMemo(
    () =>
      note.images.filter(
        (img) => !content.includes(`${WIKIDEV_IMG_PREFIX}${img.filename}`),
      ),
    [note.images, content],
  );

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    const noteId = note.id;
    return () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      if (pendingSaveRef.current) {
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        void onUpdateRef
          .current(noteId, {
            title: pending.title.trim() || "Sin título",
            content: pending.content,
          })
          .catch(() => {});
      }
    };
  }, [note.id]);

  const flushSaveNow = async (nextTitle: string, nextContent: string) => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingSaveRef.current = null;
    setSaving(true);
    setEditorError(null);
    try {
      await onUpdate(note.id, {
        title: nextTitle.trim() || "Sin título",
        content: nextContent,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setEditorError(
        err instanceof Error ? err.message : "Error al guardar la nota",
      );
    } finally {
      setSaving(false);
    }
  };

  const triggerSave = (newTitle: string, newContent: string) => {
    pendingSaveRef.current = { title: newTitle, content: newContent };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void flushSaveNow(newTitle, newContent);
    }, 800);
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(e.target.value);
    triggerSave(e.target.value, content);
  };

  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
    triggerSave(title, e.target.value);
  };

  const applyFormat = (
    prefix: string,
    suffix = "",
    placeholder = "texto",
  ) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end);
    const inner = selected || placeholder;
    const next =
      content.slice(0, start) + prefix + inner + suffix + content.slice(end);
    setContent(next);
    triggerSave(title, next);

    requestAnimationFrame(() => {
      el.focus();
      const selStart = start + prefix.length;
      const selEnd = selStart + inner.length;
      el.setSelectionRange(selStart, selEnd);
    });
  };

  const applyLinePrefix = (
    linePrefix: string | ((idx: number) => string),
    placeholder = "",
  ) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const blockStart = content.lastIndexOf("\n", start - 1) + 1;
    const nextNewline = content.indexOf("\n", end);
    const blockEnd = nextNewline === -1 ? content.length : nextNewline;
    const slice = content.slice(blockStart, blockEnd);

    const lines = slice.split("\n");
    const transformed = lines
      .map((line, idx) => {
        const prefix =
          typeof linePrefix === "function" ? linePrefix(idx) : linePrefix;
        if (!line.trim() && lines.length === 1 && placeholder) {
          return `${prefix}${placeholder}`;
        }
        return `${prefix}${line}`;
      })
      .join("\n");

    const next =
      content.slice(0, blockStart) + transformed + content.slice(blockEnd);
    setContent(next);
    triggerSave(title, next);

    requestAnimationFrame(() => {
      el.focus();
      const firstPrefix =
        typeof linePrefix === "function" ? linePrefix(0) : linePrefix;
      if (!slice.trim() && placeholder) {
        const selStart = blockStart + firstPrefix.length;
        el.setSelectionRange(selStart, selStart + placeholder.length);
      } else {
        el.setSelectionRange(blockStart, blockStart + transformed.length);
      }
    });
  };

  const insertSnippetBlock = (snippet: string, selectTarget?: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const before = content.slice(0, start);
    const after = content.slice(end);
    const lead =
      before.length === 0 || before.endsWith("\n\n")
        ? ""
        : before.endsWith("\n")
          ? "\n"
          : "\n\n";
    const trail = after.length === 0 || after.startsWith("\n") ? "\n" : "\n\n";
    const next = `${before}${lead}${snippet}${trail}${after}`;

    setContent(next);
    triggerSave(title, next);

    requestAnimationFrame(() => {
      el.focus();
      const base = (before + lead).length;
      if (selectTarget) {
        const offset = snippet.indexOf(selectTarget);
        if (offset >= 0) {
          el.setSelectionRange(
            base + offset,
            base + offset + selectTarget.length,
          );
          return;
        }
      }
      const pos = base + snippet.length + trail.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const insertLink = () => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end) || "texto del enlace";
    const urlPlaceholder = "https://";
    const inserted = `[${selected}](${urlPlaceholder})`;
    const next = content.slice(0, start) + inserted + content.slice(end);
    setContent(next);
    triggerSave(title, next);

    requestAnimationFrame(() => {
      el.focus();
      const urlStart = start + selected.length + 3;
      el.setSelectionRange(urlStart, urlStart + urlPlaceholder.length);
    });
  };

  const handleToggleChecklist = (lineIndex: number) => {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const target = lines[lineIndex];
    if (!target) return;
    lines[lineIndex] = target.replace(
      /^(\s*(?:[-*]\s+)?)\[([ xX])\]/,
      (_, lead: string, mark: string) =>
        `${lead}[${mark.toLowerCase() === "x" ? " " : "x"}]`,
    );
    const next = lines.join("\n");
    setContent(next);
    triggerSave(title, next);
  };

  const insertImageAtCursor = (img: NoteImage) => {
    const tag = buildInlineImageMarkdown(img);
    const el = textareaRef.current;
    const cursor = el ? el.selectionStart : content.length;
    const before = content.slice(0, cursor);
    const after = content.slice(el ? el.selectionEnd : cursor);
    const lead = before.length === 0 || before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
    const trail = after.length === 0 || after.startsWith("\n") ? "\n" : "\n\n";
    const next = `${before}${lead}${tag}${trail}${after}`;

    setContent(next);
    void flushSaveNow(title, next);

    // En escritorio abrimos la vista dividida para ver la imagen insertada al instante
    if (typeof window !== "undefined" && window.innerWidth >= 1024 && mode === "write") {
      setMode("split");
    }

    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      const pos = (before + lead + tag + trail).length;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(pos, pos);
    });
  };

  const uploadSingleImageFile = async (file: File) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      setEditorError("Solo se permiten imágenes JPEG, PNG, GIF o WebP.");
      return;
    }
    setUploadingImage(true);
    setEditorError(null);
    const existingIds = new Set(note.images.map((i) => i.id));
    try {
      const updated = await onUploadImage(note.id, file);
      const uploaded =
        updated.images.find((i) => !existingIds.has(i.id)) ??
        updated.images[updated.images.length - 1];
      if (uploaded) {
        insertImageAtCursor(uploaded);
      }
    } catch (err) {
      setEditorError(
        err instanceof Error ? err.message : "Error al subir la imagen",
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveInlineImage = async (img: NoteImage) => {
    setEditorError(null);
    const next = removeInlineImageMarkdown(content, img.filename);
    setContent(next);
    await flushSaveNow(title, next);
    try {
      await onDeleteImage(note.id, img.id);
    } catch (err) {
      setEditorError(
        err instanceof Error ? err.message : "Error al eliminar la imagen",
      );
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadSingleImageFile(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const items = Array.from(e.clipboardData.items);
    const imageItem = items.find((item) => item.type.startsWith("image/"));
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    void uploadSingleImageFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = Array.from(e.dataTransfer.files).find((f) =>
      f.type.startsWith("image/"),
    );
    if (file) {
      void uploadSingleImageFile(file);
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void flushSaveNow(title, content);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      applyFormat("**", "**", "negrita");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
      e.preventDefault();
      applyFormat("*", "*", "cursiva");
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = content.slice(0, start) + "  " + content.slice(end);
      setContent(next);
      triggerSave(title, next);
      requestAnimationFrame(() => {
        target.setSelectionRange(start + 2, start + 2);
      });
    }
  };

  const handleTogglePin = async () => {
    setEditorError(null);
    try {
      await onUpdate(note.id, { is_pinned: !note.is_pinned });
    } catch (err) {
      setEditorError(
        err instanceof Error ? err.message : "No se pudo actualizar la nota",
      );
    }
  };

  const confirmDelete = async () => {
    pendingSaveRef.current = null;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setShowDeleteModal(false);
    await onDelete(note.id);
  };

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString("es-ES", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  const actionBtn =
    "inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--border) bg-(--bg-2) px-2.5 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:bg-(--bg-3) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)";

  const formatBtn =
    "inline-flex h-7 w-7 items-center justify-center rounded-md text-(--text-muted) transition-colors hover:bg-(--bg-3) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent-light)";

  return (
    <div
      className="relative flex h-full flex-col bg-(--bg)"
      onPaste={handlePaste}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={handleDrop}
    >
      {/* Overlay al arrastrar una imagen */}
      {isDraggingFile && (
        <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-(--accent-light) bg-(--bg)/90 backdrop-blur-xs">
          <UploadCloud
            className="h-8 w-8 text-(--accent-light)"
            aria-hidden="true"
          />
          <p className="font-display text-base font-semibold text-(--text)">
            Suelta la imagen para adjuntarla a esta nota
          </p>
          <p className="text-xs text-(--text-muted)">
            JPEG, PNG, GIF o WebP · máximo 5 MB
          </p>
        </div>
      )}

      {/* Barra superior de acciones */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-(--border) px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {onToggleSidebar && (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-pressed={sidebarOpen}
              aria-label={
                sidebarOpen ? "Ocultar lista lateral" : "Mostrar lista lateral"
              }
              title={
                sidebarOpen ? "Ocultar lista lateral" : "Mostrar lista lateral"
              }
              className="hidden h-8 w-8 items-center justify-center rounded-lg border border-(--border) bg-(--bg-2) text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:bg-(--bg-3) hover:text-(--text) md:inline-flex focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
            >
              <PanelLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {onBack && (
            <button type="button" onClick={onBack} className={actionBtn}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Cuaderno
            </button>
          )}

          {lesson && (
            <Link
              href={lesson.href}
              title={`${lesson.area} · ${lesson.title}`}
              className="inline-flex h-8 max-w-56 items-center gap-1.5 truncate rounded-lg border border-(--accent)/35 bg-(--accent-soft) px-2.5 text-xs font-medium text-(--accent-light) transition-colors hover:border-(--accent)/65 hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{lesson.title}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </Link>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span aria-live="polite" className="mr-1.5 text-xs">
            {uploadingImage && (
              <span className="text-(--accent-light)">Subiendo imagen…</span>
            )}
            {!uploadingImage && saving && (
              <span className="text-(--text-muted)">Guardando…</span>
            )}
            {!uploadingImage && !saving && saved && (
              <span className="text-(--success)">Guardado</span>
            )}
          </span>

          <button
            type="button"
            onClick={() => void handleTogglePin()}
            aria-pressed={Boolean(note.is_pinned)}
            title={
              note.is_pinned
                ? "Desfijar nota"
                : "Fijar nota al principio del cuaderno"
            }
            className={cn(
              actionBtn,
              note.is_pinned &&
                "border-(--accent)/45 bg-(--accent-soft) text-(--accent-light) hover:text-(--text)",
            )}
          >
            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">
              {note.is_pinned ? "Fijada" : "Fijar"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => downloadNoteAsMarkdown({ title, content })}
            title="Descargar como archivo Markdown (.md)"
            className={actionBtn}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">.md</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingImage}
            title="Adjuntar imagen (también puedes pegar con Ctrl+V o arrastrar)"
            className={cn(actionBtn, "disabled:opacity-50")}
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Imagen</span>
          </button>

          <button
            type="button"
            onClick={() => setShowDeleteModal(true)}
            aria-label="Eliminar nota"
            title="Eliminar nota"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--border) bg-(--bg-2) px-2.5 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--error)/40 hover:text-(--error) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Eliminar</span>
          </button>
        </div>
      </div>

      {/* Barra de formato accesible (sin necesidad de saber Markdown) y cambio de vista */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border) bg-(--bg-2)/55 px-5 py-2">
        <div
          role="toolbar"
          aria-label="Herramientas de formato"
          className={cn(
            "flex flex-wrap items-center gap-0.5",
            mode === "preview" && "pointer-events-none opacity-40",
          )}
        >
          {/* Encabezados */}
          <button
            type="button"
            onClick={() => applyLinePrefix("# ", "Título de sección")}
            aria-label="Título grande"
            title="Título grande"
            className={formatBtn}
          >
            <Heading1 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyLinePrefix("## ", "Subtítulo")}
            aria-label="Subtítulo"
            title="Subtítulo"
            className={formatBtn}
          >
            <Heading2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyLinePrefix("### ", "Apartado")}
            aria-label="Apartado pequeño"
            title="Apartado pequeño"
            className={formatBtn}
          >
            <Heading3 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <span aria-hidden="true" className="mx-1 h-4 w-px bg-(--border)" />

          {/* Estilos de texto */}
          <button
            type="button"
            onClick={() => applyFormat("**", "**", "negrita")}
            aria-label="Negrita (Ctrl+B)"
            title="Negrita (Ctrl+B)"
            className={formatBtn}
          >
            <Bold className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyFormat("*", "*", "cursiva")}
            aria-label="Cursiva (Ctrl+I)"
            title="Cursiva (Ctrl+I)"
            className={formatBtn}
          >
            <Italic className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyFormat("~~", "~~", "tachado")}
            aria-label="Tachado"
            title="Texto tachado"
            className={formatBtn}
          >
            <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyFormat("`", "`", "código")}
            aria-label="Código en línea"
            title="Código en línea"
            className={formatBtn}
          >
            <Code className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <span aria-hidden="true" className="mx-1 h-4 w-px bg-(--border)" />

          {/* Listas y citas */}
          <button
            type="button"
            onClick={() => applyLinePrefix("- ", "Elemento")}
            aria-label="Lista con viñetas"
            title="Lista con viñetas"
            className={formatBtn}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() =>
              applyLinePrefix((idx) => `${idx + 1}. `, "Primer paso")
            }
            aria-label="Lista numerada"
            title="Lista numerada"
            className={formatBtn}
          >
            <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyLinePrefix("- [ ] ", "Tarea pendiente")}
            aria-label="Lista de tareas"
            title="Checklist de tareas"
            className={formatBtn}
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => applyLinePrefix("> ", "Idea o cita destacada")}
            aria-label="Cita destacada"
            title="Cita destacada"
            className={formatBtn}
          >
            <Quote className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <span aria-hidden="true" className="mx-1 h-4 w-px bg-(--border)" />

          {/* Bloques e inserciones */}
          <button
            type="button"
            onClick={insertLink}
            aria-label="Insertar enlace"
            title="Insertar enlace"
            className={formatBtn}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() =>
              insertSnippetBlock("```python\n# escribe tu código\n```", "# escribe tu código")
            }
            aria-label="Insertar bloque de código"
            title="Bloque de código"
            className={formatBtn}
          >
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() =>
              insertSnippetBlock(
                "| Concepto | Descripción |\n| --- | --- |\n| Ejemplo | Detalle |",
                "Concepto",
              )
            }
            aria-label="Insertar tabla"
            title="Insertar tabla"
            className={formatBtn}
          >
            <Table className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippetBlock("---")}
            aria-label="Insertar separador horizontal"
            title="Línea separadora"
            className={formatBtn}
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div
          role="group"
          aria-label="Modo de visualización"
          className="flex items-center rounded-lg border border-(--border) bg-(--bg) p-0.5"
        >
          <button
            type="button"
            onClick={() => setMode("write")}
            aria-pressed={mode === "write"}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors",
              mode === "write"
                ? "bg-(--accent-soft) text-(--accent-light)"
                : "text-(--text-muted) hover:text-(--text)",
            )}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Escribir
          </button>
          <button
            type="button"
            onClick={() => setMode("split")}
            aria-pressed={mode === "split"}
            className={cn(
              "hidden h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors lg:inline-flex",
              mode === "split"
                ? "bg-(--accent-soft) text-(--accent-light)"
                : "text-(--text-muted) hover:text-(--text)",
            )}
          >
            <Columns2 className="h-3 w-3" aria-hidden="true" />
            Dividido
          </button>
          <button
            type="button"
            onClick={() => setMode("preview")}
            aria-pressed={mode === "preview"}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors",
              mode === "preview"
                ? "bg-(--accent-soft) text-(--accent-light)"
                : "text-(--text-muted) hover:text-(--text)",
            )}
          >
            <Eye className="h-3 w-3" aria-hidden="true" />
            Vista previa
          </button>
        </div>
      </div>

      {editorError && (
        <div
          role="alert"
          className="mx-6 mt-3 flex items-center justify-between gap-2 rounded-xl border border-(--error)/30 bg-(--error)/10 px-4 py-2 text-xs text-(--error)"
        >
          <span>{editorError}</span>
          <button
            type="button"
            onClick={() => setEditorError(null)}
            aria-label="Cerrar error"
            className="rounded p-0.5 hover:bg-(--error)/15"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Título editable */}
      <div className="mx-auto w-full max-w-5xl px-6 pb-1 pt-6">
        <input
          value={title}
          onChange={handleTitleChange}
          maxLength={200}
          aria-label="Título de la nota"
          placeholder="Título de la nota…"
          className="w-full bg-transparent font-display text-3xl font-semibold tracking-[-0.025em] text-(--text) outline-none placeholder:text-(--text-muted)/60 sm:text-4xl"
        />
      </div>

      {/* Lienzo principal: Escribir / Dividido / Vista previa */}
      <div
        className={cn(
          "min-h-0 flex-1 overflow-hidden",
          mode === "split"
            ? "grid grid-cols-1 divide-y divide-(--border) lg:grid-cols-2 lg:divide-x lg:divide-y-0"
            : "flex flex-col",
        )}
      >
        {(mode === "write" || mode === "split") && (
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              mode === "write" && "mx-auto w-full max-w-5xl",
            )}
          >
            <textarea
              ref={textareaRef}
              value={content}
              onChange={handleContentChange}
              onKeyDown={handleEditorKeyDown}
              aria-label="Contenido de la nota"
              placeholder="Escribe tus apuntes en Markdown… (pega imágenes con Ctrl+V o arrástralas para insertarlas aquí)"
              className="h-full w-full flex-1 resize-none bg-transparent px-6 py-4 font-sans text-[15.5px] leading-7 text-(--text-secondary) outline-none placeholder:text-(--text-muted)/60"
            />
          </div>
        )}

        {(mode === "preview" || mode === "split") && (
          <div
            className={cn(
              "min-h-0 flex-1 overflow-y-auto px-6 py-4",
              mode === "preview" && "mx-auto w-full max-w-5xl",
              mode === "split" && "bg-(--bg-2)/30",
            )}
          >
            <NoteMarkdownPreview
              content={content}
              images={note.images}
              onToggleChecklist={handleToggleChecklist}
              onPreviewImage={setPreviewImage}
              onRemoveImage={(img) => void handleRemoveInlineImage(img)}
            />
          </div>
        )}
      </div>

      {/* Recuperación opcional solo para imágenes previas que aún no están insertadas en el texto */}
      {unplacedImages.length > 0 && (
        <div className="border-t border-(--border) bg-(--bg-2)/40 px-6 py-2.5">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2">
            <span className="text-xs text-(--text-muted)">
              Imágenes sin ubicar en el texto:
            </span>
            {unplacedImages.map((img) => (
              <div
                key={img.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-(--border) bg-(--bg) pl-1.5 pr-1 py-1 text-xs"
              >
                <Image
                  src={notesApi.getImageUrl(img.filename)}
                  alt={img.original_name}
                  width={20}
                  height={20}
                  className="h-5 w-5 rounded object-cover"
                  unoptimized
                />
                <button
                  type="button"
                  onClick={() => insertImageAtCursor(img)}
                  className="max-w-36 truncate font-medium text-(--accent-light) hover:text-(--text)"
                  title={`Insertar "${img.original_name}" en el cursor`}
                >
                  + Insertar {img.original_name}
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteImage(note.id, img.id)}
                  aria-label={`Eliminar imagen ${img.original_name}`}
                  className="rounded p-0.5 text-(--text-muted) hover:text-(--error)"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Barra inferior de estado */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-(--border) bg-(--bg-2)/50 px-5 py-2 text-[11px] tabular-nums text-(--text-muted)">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>Actualizada el {formatDate(note.updated_at)}</span>
          <span>·</span>
          <span>
            {stats.words} {stats.words === 1 ? "palabra" : "palabras"}
            {stats.readingMinutes > 0 &&
              ` · ${stats.readingMinutes} min de lectura`}
          </span>
        </div>
        <span className="hidden sm:inline">
          <kbd translate="no" className="font-mono text-(--text-secondary)">
            Ctrl+S
          </kbd>{" "}
          guardar ·{" "}
          <kbd translate="no" className="font-mono text-(--text-secondary)">
            Ctrl+V
          </kbd>{" "}
          pegar captura
        </span>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        aria-label="Seleccionar imagen para adjuntar"
        className="hidden"
        onChange={handleImageUpload}
      />

      {showDeleteModal && (
        <DeleteNoteModal
          onConfirm={confirmDelete}
          onCancel={() => setShowDeleteModal(false)}
        />
      )}

      <ModalShell
        open={Boolean(previewImage)}
        onClose={() => setPreviewImage(null)}
        labelledBy="image-lightbox-title"
        maxWidthClass="max-w-3xl"
      >
        {previewImage && (
          <div className="flex flex-col">
            <div className="flex items-center justify-between gap-4 border-b border-(--border) px-5 py-4">
              <h2
                id="image-lightbox-title"
                className="truncate text-sm font-medium text-(--text)"
              >
                {previewImage.original_name}
              </h2>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                aria-label="Cerrar vista ampliada"
                className="rounded-lg p-1 text-(--text-muted) transition-colors hover:bg-(--bg-3) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex max-h-[75vh] items-center justify-center overflow-auto bg-(--bg-code) p-4">
              <Image
                src={notesApi.getImageUrl(previewImage.filename)}
                alt={previewImage.original_name}
                width={1200}
                height={900}
                className="max-h-[68vh] w-auto rounded-lg object-contain"
                unoptimized
              />
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
}
