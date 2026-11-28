"use client";

import { useMemo, useState, type ReactNode } from "react";
import Image from "next/image";
import {
  Check,
  CheckSquare,
  Copy,
  Maximize2,
  Square,
  Trash2,
} from "lucide-react";
import {
  TOKEN_CLASSES,
  tokenizeCode,
} from "@/code-execution/utils/syntax-highlight";
import { notesApi, type NoteImage } from "@/notes/services/notes.service";
import {
  SAFE_IMAGE_FILENAME_RE,
  WIKIDEV_IMG_PREFIX,
} from "@/notes/utils/note-formatters";
import { cn } from "@/shared/utils/cn";

interface Props {
  content: string;
  images?: NoteImage[];
  onToggleChecklist?: (lineIndex: number) => void;
  onPreviewImage?: (image: NoteImage) => void;
  onRemoveImage?: (image: NoteImage) => void;
}

type Block =
  | { type: "heading"; level: 1 | 2 | 3; text: string; key: number }
  | { type: "image"; alt: string; filename: string; key: number }
  | { type: "code"; lang: string; code: string; key: number }
  | { type: "quote"; lines: string[]; key: number }
  | { type: "table"; headers: string[]; rows: string[][]; key: number }
  | { type: "hr"; key: number }
  | {
      type: "list";
      ordered: boolean;
      items: { text: string; checked?: boolean; lineIndex: number }[];
      key: number;
    }
  | { type: "paragraph"; text: string; key: number };

const CHECKLIST_RE = /^(?:[-*]\s+)?\[([ xX])\]\s+(.*)$/;
const BULLET_RE = /^[-*]\s+(.*)$/;
const ORDERED_RE = /^\d+\.\s+(.*)$/;
const STANDALONE_IMG_RE = /^!\[([^\]]*)\]\(([^)]+)\)$/;
const TABLE_SEPARATOR_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/;

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function extractSafeImageFilename(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith(WIKIDEV_IMG_PREFIX)) return null;
  const filename = trimmed.slice(WIKIDEV_IMG_PREFIX.length);
  return SAFE_IMAGE_FILENAME_RE.test(filename) ? filename : null;
}

function parseMarkdownBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || "").toLowerCase();
      const startKey = i;
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: "code",
        lang,
        code: codeLines.join("\n"),
        key: startKey,
      });
      continue;
    }

    // Standalone inline note image
    const imgMatch = trimmed.match(STANDALONE_IMG_RE);
    if (imgMatch) {
      const filename = extractSafeImageFilename(imgMatch[2]);
      if (filename) {
        blocks.push({
          type: "image",
          alt: imgMatch[1] || "Imagen adjunta",
          filename,
          key: i,
        });
        i++;
        continue;
      }
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr", key: i });
      i++;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length as 1 | 2 | 3,
        text: headingMatch[2],
        key: i,
      });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const startKey = i;
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", lines: quoteLines, key: startKey });
      continue;
    }

    // Markdown table (header row + separator row)
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      TABLE_SEPARATOR_RE.test(lines[i + 1].trim())
    ) {
      const startKey = i;
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows, key: startKey });
      continue;
    }

    // Checklist or unordered list
    if (CHECKLIST_RE.test(trimmed) || BULLET_RE.test(trimmed)) {
      const startKey = i;
      const items: { text: string; checked?: boolean; lineIndex: number }[] =
        [];
      while (i < lines.length) {
        const t = lines[i].trim();
        const chk = t.match(CHECKLIST_RE);
        if (chk) {
          items.push({
            checked: chk[1].toLowerCase() === "x",
            text: chk[2],
            lineIndex: i,
          });
          i++;
          continue;
        }
        const bul = t.match(BULLET_RE);
        if (bul) {
          items.push({ text: bul[1], lineIndex: i });
          i++;
          continue;
        }
        break;
      }
      blocks.push({ type: "list", ordered: false, items, key: startKey });
      continue;
    }

    // Ordered list
    if (ORDERED_RE.test(trimmed)) {
      const startKey = i;
      const items: { text: string; lineIndex: number }[] = [];
      while (i < lines.length) {
        const ord = lines[i].trim().match(ORDERED_RE);
        if (!ord) break;
        items.push({ text: ord[1], lineIndex: i });
        i++;
      }
      blocks.push({ type: "list", ordered: true, items, key: startKey });
      continue;
    }

    // Paragraph (join contiguous non-special lines)
    const startKey = i;
    const paraLines: string[] = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      const maybeImg = t.match(STANDALONE_IMG_RE);
      if (
        !t ||
        t.startsWith("```") ||
        (maybeImg && extractSafeImageFilename(maybeImg[2])) ||
        /^#{1,3}\s+/.test(t) ||
        t.startsWith(">") ||
        /^(-{3,}|\*{3,})$/.test(t) ||
        CHECKLIST_RE.test(t) ||
        BULLET_RE.test(t) ||
        ORDERED_RE.test(t)
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: "paragraph",
      text: paraLines.join("\n"),
      key: startKey,
    });
  }

  return blocks;
}

function isSafeHref(url: string): boolean {
  return (
    url.startsWith("https://") ||
    url.startsWith("http://") ||
    (url.startsWith("/") && !url.startsWith("//"))
  );
}

function renderInline(
  text: string,
  imagesByFilename: Map<string, NoteImage>,
  onPreviewImage?: (image: NoteImage) => void,
): ReactNode[] {
  const pattern =
    /(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\[[^\]]+\]\([^)]+\)|~~[^~\n]+~~|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  const parts = text.split(pattern);

  return parts.map((part, idx) => {
    if (!part) return null;

    const inlineImg = part.match(STANDALONE_IMG_RE);
    if (inlineImg) {
      const filename = extractSafeImageFilename(inlineImg[2]);
      if (filename) {
        const matched = imagesByFilename.get(filename);
        const alt = inlineImg[1] || matched?.original_name || "Imagen";
        return (
          <button
            key={idx}
            type="button"
            onClick={() => matched && onPreviewImage?.(matched)}
            className="my-2 block overflow-hidden rounded-xl border border-(--border) bg-(--bg-code) transition-colors hover:border-(--accent)/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
          >
            <Image
              src={notesApi.getImageUrl(filename)}
              alt={alt}
              width={900}
              height={600}
              className="max-h-96 w-auto max-w-full object-contain"
              unoptimized
            />
          </button>
        );
      }
      return inlineImg[1] || null;
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md border border-(--border) bg-(--bg-3) px-1.5 py-0.5 font-mono text-[0.875em] text-(--text)"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith("~~") && part.endsWith("~~") && part.length > 4) {
      return (
        <del key={idx} className="text-(--text-muted) line-through">
          {part.slice(2, -2)}
        </del>
      );
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-(--text)">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-(--text)">
          {part.slice(1, -1)}
        </em>
      );
    }

    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHref(href)) {
        const external = href.startsWith("http");
        return (
          <a
            key={idx}
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
            className="text-(--accent-light) underline decoration-(--accent)/45 underline-offset-4 transition-colors hover:text-(--text)"
          >
            {label}
          </a>
        );
      }
      return label;
    }

    return part;
  });
}

function CodeBlockPreview({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const highlightLang = useMemo(() => {
    if (lang === "python" || lang === "py") return "python" as const;
    if (
      lang === "javascript" ||
      lang === "js" ||
      lang === "ts" ||
      lang === "typescript"
    ) {
      return "javascript" as const;
    }
    return null;
  }, [lang]);

  const tokens = useMemo(
    () => (highlightLang ? tokenizeCode(code, highlightLang) : null),
    [code, highlightLang],
  );

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-(--border) bg-(--bg-code)">
      <div className="flex items-center justify-between border-b border-(--border) bg-(--bg-2)/70 px-3.5 py-1.5">
        <span className="font-mono text-[11px] text-(--text-muted)">
          {lang || "código"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? "Código copiado" : "Copiar código"}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-(--text-muted) transition-colors hover:bg-(--bg-3) hover:text-(--text)"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-(--success)" aria-hidden="true" />
              Copiado
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              Copiar
            </>
          )}
        </button>
      </div>
      <pre
        data-code-highlight
        className="m-0 overflow-x-auto px-4 py-3.5 font-mono text-[13.5px] leading-6 text-(--text-secondary)"
      >
        <code>
          {tokens
            ? tokens.map((tok, idx) => (
                <span key={idx} className={TOKEN_CLASSES[tok.type]}>
                  {tok.value}
                </span>
              ))
            : code}
        </code>
      </pre>
    </div>
  );
}

export function NoteMarkdownPreview({
  content,
  images = [],
  onToggleChecklist,
  onPreviewImage,
  onRemoveImage,
}: Props) {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  const imagesByFilename = useMemo(
    () => new Map(images.map((img) => [img.filename, img])),
    [images],
  );

  if (blocks.length === 0) {
    return (
      <p className="text-sm italic text-(--text-muted)">
        Nada que previsualizar todavía. Escribe texto, listas, checklists,
        bloques de código con ```python o pega una imagen con Ctrl+V.
      </p>
    );
  }

  return (
    <div className="max-w-[70ch] space-y-3 text-[15.5px] leading-7 text-(--text-secondary)">
      {blocks.map((block) => {
        if (block.type === "heading") {
          const Tag = `h${block.level}` as "h1" | "h2" | "h3";
          return (
            <Tag
              key={block.key}
              className={cn(
                "font-display font-semibold tracking-[-0.02em] text-(--text)",
                block.level === 1 && "mt-6 text-2xl",
                block.level === 2 &&
                  "mt-6 border-b border-(--border) pb-1.5 text-xl",
                block.level === 3 && "mt-5 text-lg",
              )}
            >
              {renderInline(block.text, imagesByFilename, onPreviewImage)}
            </Tag>
          );
        }

        if (block.type === "image") {
          const matched = imagesByFilename.get(block.filename);
          const alt = block.alt || matched?.original_name || "Imagen";

          return (
            <figure
              key={block.key}
              className="group relative my-4 inline-block max-w-full overflow-hidden rounded-xl border border-(--border) bg-(--bg-code)"
            >
              <button
                type="button"
                onClick={() =>
                  onPreviewImage?.(
                    matched ?? {
                      id: -1,
                      note_id: -1,
                      filename: block.filename,
                      original_name: alt,
                      created_at: "",
                    },
                  )
                }
                aria-label={`Ampliar imagen ${alt}`}
                className="block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
              >
                <Image
                  src={notesApi.getImageUrl(block.filename)}
                  alt={alt}
                  width={1000}
                  height={700}
                  className="max-h-[26rem] w-auto max-w-full object-contain"
                  unoptimized
                />
              </button>

              <div className="absolute right-2.5 top-2.5 flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() =>
                    onPreviewImage?.(
                      matched ?? {
                        id: -1,
                        note_id: -1,
                        filename: block.filename,
                        original_name: alt,
                        created_at: "",
                      },
                    )
                  }
                  aria-label={`Ver ${alt} en grande`}
                  title="Ver en grande"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-(--border-hover) bg-(--bg)/85 text-(--text-secondary) backdrop-blur-xs transition-colors hover:text-(--text)"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {matched && onRemoveImage && (
                  <button
                    type="button"
                    onClick={() => onRemoveImage(matched)}
                    aria-label={`Eliminar imagen ${alt}`}
                    title="Eliminar imagen de la nota"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-(--error)/40 bg-(--bg)/85 text-(--error) backdrop-blur-xs transition-colors hover:bg-(--error)/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </figure>
          );
        }

        if (block.type === "code") {
          return (
            <CodeBlockPreview
              key={block.key}
              lang={block.lang}
              code={block.code}
            />
          );
        }

        if (block.type === "hr") {
          return <hr key={block.key} className="my-5 border-(--border)" />;
        }

        if (block.type === "table") {
          return (
            <div
              key={block.key}
              className="my-4 overflow-x-auto rounded-xl border border-(--border)"
            >
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-(--border) bg-(--bg-2)">
                  <tr>
                    {block.headers.map((h, idx) => (
                      <th
                        key={idx}
                        className="px-3.5 py-2.5 font-semibold text-(--text)"
                      >
                        {renderInline(h, imagesByFilename, onPreviewImage)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--border)">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="bg-(--bg)">
                      {block.headers.map((_, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-3.5 py-2 text-(--text-secondary)"
                        >
                          {renderInline(
                            row[cIdx] ?? "",
                            imagesByFilename,
                            onPreviewImage,
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === "quote") {
          return (
            <blockquote
              key={block.key}
              className="rounded-xl border border-(--border) bg-(--bg-2) px-4 py-3 text-sm leading-6 text-(--text-secondary)"
            >
              {block.lines.map((line, idx) => (
                <p key={idx} className="m-0">
                  {renderInline(line, imagesByFilename, onPreviewImage)}
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.type === "list") {
          if (block.ordered) {
            return (
              <ol key={block.key} className="list-decimal space-y-1.5 pl-5">
                {block.items.map((item) => (
                  <li key={item.lineIndex}>
                    {renderInline(item.text, imagesByFilename, onPreviewImage)}
                  </li>
                ))}
              </ol>
            );
          }

          return (
            <ul key={block.key} className="space-y-1.5">
              {block.items.map((item) => {
                if (item.checked !== undefined) {
                  return (
                    <li
                      key={item.lineIndex}
                      className="flex items-start gap-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleChecklist?.(item.lineIndex)}
                        aria-label={
                          item.checked
                            ? `Desmarcar "${item.text}"`
                            : `Marcar "${item.text}" como completado`
                        }
                        className="mt-1 shrink-0 rounded text-(--accent-light) transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
                      >
                        {item.checked ? (
                          <CheckSquare
                            className="h-4 w-4 text-(--success)"
                            aria-hidden="true"
                          />
                        ) : (
                          <Square
                            className="h-4 w-4 text-(--text-muted)"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                      <span
                        className={cn(
                          item.checked && "text-(--text-muted) line-through",
                        )}
                      >
                        {renderInline(
                          item.text,
                          imagesByFilename,
                          onPreviewImage,
                        )}
                      </span>
                    </li>
                  );
                }

                return (
                  <li key={item.lineIndex} className="ml-5 list-disc">
                    {renderInline(item.text, imagesByFilename, onPreviewImage)}
                  </li>
                );
              })}
            </ul>
          );
        }

        return (
          <p key={block.key} className="whitespace-pre-line">
            {renderInline(block.text, imagesByFilename, onPreviewImage)}
          </p>
        );
      })}
    </div>
  );
}
