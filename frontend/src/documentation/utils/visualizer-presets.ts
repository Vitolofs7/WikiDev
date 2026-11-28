export interface VisualizerStackFrame {
  name: string;
  locals: Record<string, string | number | boolean>;
}

export interface VisualizerArrayState {
  values: number[];
  active?: number[];
  swapped?: number[];
  sorted?: number[];
  discarded?: number[];
  pointers?: Record<string, number>;
}

export interface VisualizerStep {
  line: number;
  explanation: string;
  variables?: Record<string, string | number | boolean>;
  stack?: VisualizerStackFrame[];
  array?: VisualizerArrayState;
  output?: string[];
}

export interface VisualizerPresetData {
  title: string;
  language: "python" | "javascript";
  code: string;
  mode: "bars" | "cells";
  steps: VisualizerStep[];
}

export type VisualizerPresetId = "bubble-sort" | "binary-search" | "call-stack";

function buildBubbleSortPreset(): VisualizerPresetData {
  const code = `def bubble_sort(arr):
    n = len(arr)
    for i in range(n):
        for j in range(0, n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr`;

  const arr = [42, 18, 35, 11, 27];
  const n = arr.length;
  const sorted: number[] = [];
  const steps: VisualizerStep[] = [
    {
      line: 1,
      explanation:
        "Recibimos la lista desordenada [42, 18, 35, 11, 27] para ordenarla de menor a mayor.",
      variables: { n },
      array: { values: [...arr] },
    },
  ];

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n - i - 1; j++) {
      const a = arr[j];
      const b = arr[j + 1];
      steps.push({
        line: 5,
        explanation:
          a > b
            ? `Comparamos arr[${j}] (${a}) > arr[${j + 1}] (${b}): se cumple, hay que intercambiarlos.`
            : `Comparamos arr[${j}] (${a}) > arr[${j + 1}] (${b}): ya están en orden.`,
        variables: { i, j, "arr[j]": a, "arr[j+1]": b },
        array: {
          values: [...arr],
          active: [j, j + 1],
          sorted: [...sorted],
        },
      });

      if (a > b) {
        [arr[j], arr[j + 1]] = [arr[j + 1], arr[j]];
        steps.push({
          line: 6,
          explanation: `Intercambiamos ${a} y ${b} de posición.`,
          variables: { i, j, "arr[j]": arr[j], "arr[j+1]": arr[j + 1] },
          array: {
            values: [...arr],
            swapped: [j, j + 1],
            sorted: [...sorted],
          },
        });
      }
    }
    sorted.push(n - 1 - i);
  }

  steps.push({
    line: 7,
    explanation:
      "Todas las pasadas terminaron: devolvemos la lista completamente ordenada.",
    variables: { n },
    array: { values: [...arr], sorted: arr.map((_, idx) => idx) },
    output: [`[${arr.join(", ")}]`],
  });

  return {
    title: "Bubble Sort paso a paso",
    language: "python",
    code,
    mode: "bars",
    steps,
  };
}

function buildBinarySearchPreset(): VisualizerPresetData {
  const code = `def busqueda_binaria(arr, objetivo):
    izq, der = 0, len(arr) - 1
    while izq <= der:
        mid = (izq + der) // 2
        if arr[mid] == objetivo:
            return mid
        elif arr[mid] < objetivo:
            izq = mid + 1
        else:
            der = mid - 1
    return -1`;

  const arr = [4, 8, 15, 16, 23, 42, 56, 72];
  const objetivo = 23;
  let izq = 0;
  let der = arr.length - 1;
  const discarded = new Set<number>();

  const steps: VisualizerStep[] = [
    {
      line: 2,
      explanation: `Buscamos ${objetivo} en una lista ordenada de ${arr.length} elementos. Inicializamos izq = 0 y der = ${der}.`,
      variables: { objetivo, izq, der },
      array: {
        values: arr,
        pointers: { izq, der },
      },
    },
  ];

  while (izq <= der) {
    const mid = Math.floor((izq + der) / 2);
    const valorMid = arr[mid];

    steps.push({
      line: 4,
      explanation: `Calculamos el punto medio mid = (${izq} + ${der}) // 2 = ${mid}, cuyo valor es ${valorMid}.`,
      variables: { objetivo, izq, mid, der, "arr[mid]": valorMid },
      array: {
        values: arr,
        active: [mid],
        discarded: Array.from(discarded),
        pointers: { izq, mid, der },
      },
    });

    if (valorMid === objetivo) {
      steps.push({
        line: 6,
        explanation: `¡Encontrado! arr[${mid}] == ${objetivo}. Devolvemos el índice ${mid} en solo ${Math.ceil(steps.length / 2)} comparaciones.`,
        variables: { objetivo, izq, mid, der, resultado: mid },
        array: {
          values: arr,
          sorted: [mid],
          discarded: Array.from(discarded),
          pointers: { mid },
        },
        output: [`Índice encontrado: ${mid}`],
      });
      break;
    } else if (valorMid < objetivo) {
      for (let k = izq; k <= mid; k++) discarded.add(k);
      izq = mid + 1;
      steps.push({
        line: 8,
        explanation: `${valorMid} < ${objetivo}: descartamos toda la mitad izquierda y movemos izq a ${izq}.`,
        variables: { objetivo, izq, mid, der },
        array: {
          values: arr,
          discarded: Array.from(discarded),
          pointers: { izq, der },
        },
      });
    } else {
      for (let k = mid; k <= der; k++) discarded.add(k);
      der = mid - 1;
      steps.push({
        line: 10,
        explanation: `${valorMid} > ${objetivo}: descartamos toda la mitad derecha y movemos der a ${der}.`,
        variables: { objetivo, izq, mid, der },
        array: {
          values: arr,
          discarded: Array.from(discarded),
          pointers: { izq, der },
        },
      });
    }
  }

  return {
    title: "Búsqueda binaria paso a paso",
    language: "python",
    code,
    mode: "cells",
    steps,
  };
}

function buildCallStackPreset(): VisualizerPresetData {
  const code = `def factorial(n):
    if n <= 1:
        return 1
    parcial = factorial(n - 1)
    return n * parcial

resultado = factorial(4)
print(resultado)`;

  const steps: VisualizerStep[] = [
    {
      line: 7,
      explanation: "El módulo principal llama a factorial(4) y crea el primer marco en la pila.",
      stack: [{ name: "<module>", locals: {} }],
    },
    {
      line: 4,
      explanation: "factorial(4): n es 4 (> 1), así que se pausa esperando a factorial(3).",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4 } },
      ],
    },
    {
      line: 4,
      explanation: "factorial(3): n es 3 (> 1), se apila una nueva llamada a factorial(2).",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4 } },
        { name: "factorial(3)", locals: { n: 3 } },
      ],
    },
    {
      line: 4,
      explanation: "factorial(2): n es 2 (> 1), se apila una nueva llamada a factorial(1).",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4 } },
        { name: "factorial(3)", locals: { n: 3 } },
        { name: "factorial(2)", locals: { n: 2 } },
      ],
    },
    {
      line: 3,
      explanation: "Caso base alcanzado: factorial(1) cumple n <= 1 y devuelve 1.",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4 } },
        { name: "factorial(3)", locals: { n: 3 } },
        { name: "factorial(2)", locals: { n: 2 } },
        { name: "factorial(1)", locals: { n: 1, retorno: 1 } },
      ],
    },
    {
      line: 5,
      explanation: "factorial(2) recibe parcial = 1, calcula 2 * 1 = 2 y se retira de la pila.",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4 } },
        { name: "factorial(3)", locals: { n: 3 } },
        { name: "factorial(2)", locals: { n: 2, parcial: 1, retorno: 2 } },
      ],
    },
    {
      line: 5,
      explanation: "factorial(3) recibe parcial = 2, calcula 3 * 2 = 6 y se retira de la pila.",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4 } },
        { name: "factorial(3)", locals: { n: 3, parcial: 2, retorno: 6 } },
      ],
    },
    {
      line: 5,
      explanation: "factorial(4) recibe parcial = 6, calcula 4 * 6 = 24 y devuelve el resultado final.",
      stack: [
        { name: "<module>", locals: {} },
        { name: "factorial(4)", locals: { n: 4, parcial: 6, retorno: 24 } },
      ],
    },
    {
      line: 8,
      explanation: "La pila vuelve al módulo principal con resultado = 24 y lo imprime por consola.",
      stack: [{ name: "<module>", locals: { resultado: 24 } }],
      output: ["24"],
    },
  ];

  return {
    title: "Pila de llamadas en recursividad — factorial(4)",
    language: "python",
    code,
    mode: "cells",
    steps,
  };
}

const PRESET_BUILDERS: Record<VisualizerPresetId, () => VisualizerPresetData> = {
  "bubble-sort": buildBubbleSortPreset,
  "binary-search": buildBinarySearchPreset,
  "call-stack": buildCallStackPreset,
};

export function getVisualizerPreset(
  id: VisualizerPresetId,
): VisualizerPresetData {
  return PRESET_BUILDERS[id]();
}
