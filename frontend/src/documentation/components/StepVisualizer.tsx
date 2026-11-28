"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Terminal,
} from "lucide-react";
import {
  TOKEN_CLASSES,
  tokenizeCode,
} from "@/code-execution/utils/syntax-highlight";
import {
  getVisualizerPreset,
  type VisualizerPresetId,
  type VisualizerStep,
} from "@/documentation/utils/visualizer-presets";
import { cn } from "@/shared/utils/cn";

export interface StepVisualizerProps {
  preset?: VisualizerPresetId;
  title?: string;
  language?: "python" | "javascript";
  code?: string;
  steps?: VisualizerStep[];
  mode?: "bars" | "cells";
}

const SPEEDS = [
  { label: "0.5×", ms: 1600 },
  { label: "1×", ms: 950 },
  { label: "2×", ms: 480 },
] as const;

type StepStatusTone = "accent" | "warning" | "success" | "neutral";

function getStepBadge(
  step: VisualizerStep,
  prev: VisualizerStep | null,
  isLast: boolean,
): { label: string; tone: StepStatusTone } {
  if (isLast) return { label: "Completado", tone: "success" };
  if (step.array?.swapped && step.array.swapped.length > 0) {
    return { label: "Intercambio", tone: "warning" };
  }
  if (step.array?.active && step.array.active.length > 0) {
    return { label: "Comparando", tone: "accent" };
  }
  if (step.array?.discarded && step.array.discarded.length > 0) {
    return { label: "Descartando mitad", tone: "warning" };
  }
  if (step.stack) {
    const prevLen = prev?.stack?.length ?? 0;
    const topFrame = step.stack[step.stack.length - 1];
    if (topFrame && "retorno" in topFrame.locals) {
      return { label: "Retorno", tone: "success" };
    }
    if (step.stack.length > prevLen && prevLen > 0) {
      return { label: "Apilando marco", tone: "accent" };
    }
  }
  return { label: "Inicio", tone: "neutral" };
}

const BADGE_TONE_CLASSES: Record<StepStatusTone, string> = {
  accent: "border-(--accent)/45 bg-(--accent-soft) text-(--accent-light)",
  warning: "border-(--warning)/45 bg-(--warning)/12 text-(--warning)",
  success: "border-(--success)/45 bg-(--success)/12 text-(--success)",
  neutral: "border-(--border-hover) bg-(--bg-3) text-(--text-secondary)",
};

const BANNER_ACCENT_CLASSES: Record<StepStatusTone, string> = {
  accent: "border-l-(--accent-light)",
  warning: "border-l-(--warning)",
  success: "border-l-(--success)",
  neutral: "border-l-(--border-hover)",
};

export function StepVisualizer({
  preset,
  title: titleProp,
  language: languageProp,
  code: codeProp,
  steps: stepsProp,
  mode: modeProp,
}: StepVisualizerProps) {
  const presetData = useMemo(
    () => (preset ? getVisualizerPreset(preset) : null),
    [preset],
  );

  const title = titleProp ?? presetData?.title ?? "Visualizador paso a paso";
  const language = languageProp ?? presetData?.language ?? "python";
  const code = (codeProp ?? presetData?.code ?? "").trim();
  const steps = useMemo(
    () => stepsProp ?? presetData?.steps ?? [],
    [stepsProp, presetData],
  );
  const mode = modeProp ?? presetData?.mode ?? "cells";

  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(1);

  const safeIndex = Math.min(stepIndex, Math.max(steps.length - 1, 0));
  const current = steps[safeIndex];
  const previous = safeIndex > 0 ? steps[safeIndex - 1] : null;
  const isAtEnd = safeIndex >= steps.length - 1;

  // Precomputamos qué paneles existen en toda la traza para reservar
  // un layout 100 % estable y sin saltos entre pasos.
  const layoutFlags = useMemo(() => {
    const hasArray = steps.some((s) => Boolean(s.array));
    const hasVariables = steps.some(
      (s) => s.variables && Object.keys(s.variables).length > 0,
    );
    const hasStack = steps.some((s) => s.stack && s.stack.length > 0);
    const hasOutput = steps.some((s) => s.output && s.output.length > 0);
    const maxStackDepth = steps.reduce(
      (max, s) => Math.max(max, s.stack?.length ?? 0),
      0,
    );
    return { hasArray, hasVariables, hasStack, hasOutput, maxStackDepth };
  }, [steps]);

  const codeLines = useMemo(
    () =>
      code.split("\n").map((line) => ({
        raw: line,
        tokens: tokenizeCode(line, language),
      })),
    [code, language],
  );

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      if (safeIndex >= steps.length - 1) {
        setPlaying(false);
        return;
      }
      setStepIndex((i) => Math.min(i + 1, steps.length - 1));
    }, SPEEDS[speedIndex].ms);
    return () => clearTimeout(id);
  }, [playing, safeIndex, steps.length, speedIndex]);

  if (!current) return null;

  const handlePrev = () => {
    setPlaying(false);
    setStepIndex((i) => Math.max(0, i - 1));
  };

  const handleNext = () => {
    setPlaying(false);
    setStepIndex((i) => Math.min(steps.length - 1, i + 1));
  };

  const handleReset = () => {
    setPlaying(false);
    setStepIndex(0);
  };

  const handlePlayToggle = () => {
    if (isAtEnd) {
      setStepIndex(0);
      setPlaying(true);
    } else {
      setPlaying((p) => !p);
    }
  };

  const maxBarValue = current.array
    ? Math.max(...current.array.values, 1)
    : 1;
  const badge = getStepBadge(current, previous, isAtEnd);
  const progressPct =
    steps.length > 1 ? Math.round((safeIndex / (steps.length - 1)) * 100) : 100;

  return (
    <section
      aria-label={title}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          handlePrev();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          handleNext();
        }
      }}
      className="my-8 overflow-hidden rounded-2xl border border-(--border-hover) bg-(--bg-2) shadow-[0_12px_36px_rgba(0,0,0,0.24)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-(--border) px-5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            translate="no"
            className="shrink-0 rounded-md bg-(--accent-soft) px-2 py-0.5 font-mono text-xs font-medium text-(--accent-light)"
          >
            {language === "python" ? "Python" : "JavaScript"}
          </span>
          <span className="truncate font-display text-sm font-semibold text-(--text)">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-medium tabular-nums text-(--text-muted)">
            Paso{" "}
            <strong className="font-semibold text-(--text)">
              {safeIndex + 1}
            </strong>{" "}
            de {steps.length}
          </span>
          <div
            role="group"
            aria-label="Velocidad de reproducción"
            className="flex items-center rounded-lg border border-(--border) bg-(--bg) p-0.5"
          >
            {SPEEDS.map((s, idx) => (
              <button
                key={s.label}
                type="button"
                onClick={() => setSpeedIndex(idx)}
                className={cn(
                  "rounded-md px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent-light)",
                  speedIndex === idx
                    ? "bg-(--accent-soft) font-medium text-(--accent-light)"
                    : "text-(--text-muted) hover:text-(--text)",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Narration strip — altura fija con borde de estado para lectura inmediata */}
      <div
        aria-live="polite"
        className={cn(
          "flex min-h-[68px] flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-l-[3px] border-(--border) bg-(--bg)/80 px-4 py-2.5 transition-colors duration-200 sm:h-[68px] sm:flex-nowrap sm:px-5",
          BANNER_ACCENT_CLASSES[badge.tone],
        )}
      >
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
              BADGE_TONE_CLASSES[badge.tone],
            )}
          >
            {badge.label}
          </span>
          <span className="rounded-md border border-(--border) bg-(--bg-2) px-2 py-0.5 font-mono text-[11px] tabular-nums text-(--text-muted)">
            L{current.line}
          </span>
        </div>
        <div className="min-w-0 flex-1 text-[13.5px] leading-snug text-(--text)">
          {current.explanation}
        </div>
      </div>

      {/* Main split — altura fija en escritorio (lg:h-[420px]) y más espacio para el escenario visual */}
      <div className="grid grid-cols-1 divide-y divide-(--border) lg:h-[420px] lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.18fr)] lg:divide-x lg:divide-y-0">
        {/* Code pane */}
        <div className="flex h-[250px] min-w-0 flex-col bg-(--bg-code) lg:h-full">
          <div className="flex-1 overflow-auto py-4">
            <div className="font-mono text-[13px] leading-6">
              {codeLines.map((line, idx) => {
                const lineNumber = idx + 1;
                const isActive = current.line === lineNumber;
                const wasPrev =
                  !isActive && previous !== null && previous.line === lineNumber;
                return (
                  <div
                    key={lineNumber}
                    className={cn(
                      "flex items-baseline whitespace-pre border-l-2 pr-4 pl-3 transition-colors duration-150",
                      isActive
                        ? "border-(--accent-light) bg-(--accent-soft)"
                        : wasPrev
                          ? "border-(--border-hover)/50 bg-white/[0.02]"
                          : "border-transparent",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mr-2 inline-block w-3 shrink-0 text-xs",
                        isActive ? "text-(--accent-light)" : "text-transparent",
                      )}
                    >
                      ▸
                    </span>
                    <span
                      className={cn(
                        "mr-3.5 inline-block w-4 shrink-0 select-none text-right text-xs tabular-nums",
                        isActive
                          ? "font-semibold text-(--accent-light)"
                          : "text-[#4c5e75]",
                      )}
                    >
                      {lineNumber}
                    </span>
                    <span className="min-w-0">
                      {line.tokens.length === 0 ? (
                        " "
                      ) : (
                        line.tokens.map((tok, j) => (
                          <span key={j} className={TOKEN_CLASSES[tok.type]}>
                            {tok.value}
                          </span>
                        ))
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Visual state pane — altura fija, 0 solapes y 0 scroll horizontal */}
        <div className="flex h-[420px] min-w-0 flex-col justify-between gap-3.5 bg-(--bg) p-4 lg:h-full">
          {/* Array visualization (bars or cells) */}
          {layoutFlags.hasArray && current.array && (
            <div className="flex h-[172px] shrink-0 flex-col">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-(--text-muted)">
                  Estado del array
                </span>
                {mode === "bars" ? (
                  <div className="flex items-center gap-3 text-[11px] text-(--text-muted)">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-(--accent-light)" />
                      Comparando
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-(--warning)" />
                      Intercambio
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-(--success)" />
                      Ordenado
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 text-[11px] text-(--text-muted)">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-(--accent-light)" />
                      Centro
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-(--success)" />
                      Encontrado
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#4c5e75]" />
                      Descartado
                    </span>
                  </div>
                )}
              </div>

              {mode === "bars" ? (
                <div className="flex flex-1 items-end gap-2.5 rounded-xl border border-(--border) bg-(--bg-2) px-4 pb-2.5 pt-4">
                  {current.array.values.map((val, idx) => {
                    const isSwapped = current.array?.swapped?.includes(idx);
                    const isActive = current.array?.active?.includes(idx);
                    const isSorted = current.array?.sorted?.includes(idx);
                    const heightPct = Math.max(
                      22,
                      Math.round((val / maxBarValue) * 100),
                    );

                    return (
                      <div
                        key={idx}
                        className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                      >
                        <span
                          className={cn(
                            "inline-flex h-4 items-center gap-0.5 font-mono text-xs font-semibold tabular-nums",
                            isSwapped
                              ? "text-(--warning)"
                              : isActive
                                ? "text-(--accent-light)"
                                : isSorted
                                  ? "text-(--success)"
                                  : "text-(--text)",
                          )}
                        >
                          {val}
                          {isSwapped && (
                            <ArrowLeftRight
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          )}
                          {isSorted && !isSwapped && !isActive && (
                            <Check className="h-3 w-3" aria-hidden="true" />
                          )}
                        </span>
                        <div className="flex w-full flex-1 items-end">
                          <div
                            className={cn(
                              "w-full rounded-t-lg border transition-[height,background-color,border-color] duration-300 ease-out",
                              isSwapped
                                ? "border-(--warning) bg-(--warning)"
                                : isActive
                                  ? "border-(--accent-light) bg-(--accent-light)"
                                  : isSorted
                                    ? "border-(--success) bg-(--success)/85"
                                    : "border-(--border-hover) bg-(--bg-3)",
                            )}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span
                          className={cn(
                            "font-mono text-[10px] tabular-nums",
                            isSwapped
                              ? "font-semibold text-(--warning)"
                              : isActive
                                ? "font-semibold text-(--accent-light)"
                                : "text-(--text-muted)",
                          )}
                        >
                          [{idx}]
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-1 items-center rounded-xl border border-(--border) bg-(--bg-2) px-3 py-2.5">
                  <div
                    className="grid w-full gap-1.5"
                    style={{
                      gridTemplateColumns: `repeat(${current.array.values.length}, minmax(0, 1fr))`,
                    }}
                  >
                    {current.array.values.map((val, idx) => {
                      const isFound = current.array?.sorted?.includes(idx);
                      const isActive = current.array?.active?.includes(idx);
                      const isDiscarded =
                        current.array?.discarded?.includes(idx);
                      const pointerLabels = Object.entries(
                        current.array?.pointers ?? {},
                      )
                        .filter(([, pos]) => pos === idx)
                        .map(([label]) => label);

                      return (
                        <div
                          key={idx}
                          className="flex min-w-0 flex-col items-center gap-1"
                        >
                          <span
                            className={cn(
                              "font-mono text-[10px] tabular-nums",
                              isFound
                                ? "font-semibold text-(--success)"
                                : isActive
                                  ? "font-semibold text-(--accent-light)"
                                  : isDiscarded
                                    ? "text-[#4c5e75]"
                                    : "text-(--text-muted)",
                            )}
                          >
                            [{idx}]
                          </span>
                          <div
                            className={cn(
                              "flex h-11 w-full items-center justify-center rounded-lg border font-mono text-sm font-semibold tabular-nums transition-colors duration-200",
                              isFound
                                ? "border-(--success) bg-(--success)/18 text-(--success) shadow-[0_0_0_1px_rgba(74,222,128,0.25)]"
                                : isActive
                                  ? "border-(--accent-light) bg-(--accent-soft) text-(--accent-light) shadow-[0_0_0_1px_rgba(105,210,222,0.25)]"
                                  : isDiscarded
                                    ? "border-(--border)/60 bg-(--bg)/70 text-[#52657d] line-through"
                                    : "border-(--border-hover) bg-(--bg-3)/70 text-(--text)",
                            )}
                          >
                            {val}
                          </div>
                          {/* Bandeja de altura fija para punteros */}
                          <div className="flex h-10 w-full flex-col items-center justify-start gap-0.5">
                            {pointerLabels.length > 0 && (
                              <span
                                aria-hidden="true"
                                className="text-[8px] leading-none text-(--text-muted)"
                              >
                                ▲
                              </span>
                            )}
                            <div className="flex flex-wrap justify-center gap-0.5">
                              {pointerLabels.map((label) => (
                                <span
                                  key={label}
                                  className={cn(
                                    "rounded px-1 py-0.5 font-mono text-[9.5px] font-medium leading-none",
                                    label === "mid"
                                      ? "bg-(--accent-soft) text-(--accent-light)"
                                      : label === "izq"
                                        ? "bg-(--bg-3) text-(--text)"
                                        : "bg-(--warning)/18 text-(--warning)",
                                  )}
                                >
                                  {label}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Variables — altura fija y tarjetas compactas sin solape */}
          {layoutFlags.hasVariables && (
            <div className="flex h-[132px] shrink-0 flex-col">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-(--text-muted)">
                  Variables
                </span>
                <span className="text-[11px] text-(--text-muted)">
                  Borde cian = valor actualizado
                </span>
              </div>
              <div className="grid flex-1 grid-cols-3 content-start gap-2">
                {Object.entries(current.variables ?? {}).map(
                  ([name, value]) => {
                    const prevVal = previous?.variables?.[name];
                    const changed =
                      prevVal !== undefined && prevVal !== value;
                    const isNew =
                      previous !== null && prevVal === undefined;
                    return (
                      <div
                        key={name}
                        className={cn(
                          "flex h-[48px] flex-col justify-center rounded-xl border px-2.5 py-1.5 transition-colors duration-200",
                          changed || isNew
                            ? "border-(--accent)/55 bg-(--accent-soft)"
                            : "border-(--border) bg-(--bg-2)",
                        )}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-mono text-[11px] leading-none text-(--text-muted)">
                            {name}
                          </span>
                          {changed && (
                            <span className="shrink-0 font-mono text-[10px] leading-none text-(--accent-light)">
                              {String(prevVal)}→
                            </span>
                          )}
                        </div>
                        <div className="mt-1 truncate font-mono text-sm font-semibold leading-none tabular-nums text-(--text)">
                          {String(value)}
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
            </div>
          )}

          {/* Call Stack — pozo fijo LIFO donde caben todos los marcos sin scroll */}
          {layoutFlags.hasStack && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-(--text-muted)">
                <span className="inline-flex items-center gap-1.5">
                  <Layers
                    className="h-3.5 w-3.5 text-(--accent-light)"
                    aria-hidden="true"
                  />
                  Pila de llamadas (LIFO)
                </span>
                <span className="font-mono text-[11px] tabular-nums text-(--text-secondary)">
                  {current.stack?.length ?? 0} / {layoutFlags.maxStackDepth}{" "}
                  marcos
                </span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col-reverse justify-start gap-1.5 overflow-y-auto rounded-xl border border-(--border) bg-(--bg-2)/55 p-2.5">
                {(current.stack ?? []).map((frame, idx) => {
                  const isTop = idx === (current.stack?.length ?? 0) - 1;
                  const entries = Object.entries(frame.locals);
                  const hasReturn = "retorno" in frame.locals;
                  return (
                    <div
                      key={`${frame.name}-${idx}`}
                      className={cn(
                        "flex min-h-[48px] flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border px-3 py-1.5 transition-colors duration-200",
                        isTop && hasReturn
                          ? "border-(--success)/55 bg-(--success)/10"
                          : isTop
                            ? "border-(--accent)/55 bg-(--accent-soft)"
                            : "border-(--border) bg-(--bg-2)",
                      )}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="font-mono text-[10px] tabular-nums text-(--text-muted)">
                          #{idx + 1}
                        </span>
                        <span
                          className={cn(
                            "font-mono text-xs font-semibold",
                            isTop && hasReturn
                              ? "text-(--success)"
                              : isTop
                                ? "text-(--accent-light)"
                                : "text-(--text)",
                          )}
                        >
                          {frame.name}
                        </span>
                        {entries.map(([k, v]) => (
                          <span
                            key={k}
                            className={cn(
                              "rounded-md border px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums",
                              k === "retorno"
                                ? "border-(--success)/40 bg-(--success)/12 text-(--success)"
                                : "border-(--border) bg-(--bg) text-(--text-secondary)",
                            )}
                          >
                            {k}=
                            <strong className="text-(--text)">
                              {String(v)}
                            </strong>
                          </span>
                        ))}
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                          isTop && hasReturn
                            ? "bg-(--success)/15 text-(--success)"
                            : isTop
                              ? "bg-(--accent-soft) text-(--accent-light)"
                              : "text-(--text-muted)",
                        )}
                      >
                        {isTop
                          ? hasReturn
                            ? "retornando"
                            : "activo"
                          : "en espera"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Output — franja horizontal compacta de altura fija */}
          {layoutFlags.hasOutput && (
            <div className="flex h-[48px] shrink-0 items-center gap-3 rounded-xl border border-(--border) bg-(--bg-code) px-3.5">
              <div className="flex shrink-0 items-center gap-1.5 border-r border-(--border) pr-3 text-[11px] font-medium text-(--text-muted)">
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                Salida
              </div>
              {current.output && current.output.length > 0 ? (
                <pre
                  data-code-output="stdout"
                  className="m-0 min-w-0 flex-1 truncate font-mono text-xs font-medium text-(--success)"
                >
                  {current.output.join(" · ")}
                </pre>
              ) : (
                <span className="truncate font-mono text-xs text-(--text-muted)/60">
                  Sin salida todavía…
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--border) bg-(--bg-2) px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            disabled={safeIndex === 0 && !playing}
            aria-label="Reiniciar visualización"
            title="Reiniciar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--border) bg-(--bg) text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handlePrev}
            disabled={safeIndex === 0}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-(--border) bg-(--bg) px-3 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Anterior
          </button>

          <button
            type="button"
            onClick={handlePlayToggle}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-(--accent) px-3.5 text-xs font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
          >
            {playing ? (
              <>
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                Pausar
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {isAtEnd ? "Repetir" : "Reproducir"}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleNext}
            disabled={isAtEnd}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-(--border) bg-(--bg) px-3 text-xs font-medium text-(--text-secondary) transition-colors hover:border-(--border-hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)"
          >
            Siguiente
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Timeline segmentada clicable (<= 24 pasos) o slider para trazas largas */}
        <div className="flex w-full items-center gap-3 sm:w-auto">
          {steps.length <= 24 ? (
            <div
              role="group"
              aria-label="Línea temporal de pasos"
              className="flex flex-1 items-center gap-1 sm:w-48"
            >
              {steps.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIndex(idx);
                  }}
                  aria-label={`Ir al paso ${idx + 1}`}
                  aria-current={idx === safeIndex ? "step" : undefined}
                  className={cn(
                    "h-2 flex-1 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)",
                    idx === safeIndex
                      ? "bg-(--accent-light)"
                      : idx < safeIndex
                        ? "bg-(--accent)/55 hover:bg-(--accent)"
                        : "bg-(--bg-3) hover:bg-(--border-hover)",
                  )}
                />
              ))}
            </div>
          ) : (
            <input
              type="range"
              min={0}
              max={Math.max(steps.length - 1, 0)}
              value={safeIndex}
              aria-label="Seleccionar paso de ejecución"
              onChange={(e) => {
                setPlaying(false);
                setStepIndex(Number(e.target.value));
              }}
              className="h-1.5 flex-1 cursor-pointer accent-(--accent) sm:w-48"
            />
          )}
          <span className="hidden w-9 text-right font-mono text-[11px] tabular-nums text-(--text-muted) sm:inline">
            {progressPct}%
          </span>
        </div>
      </div>
    </section>
  );
}
