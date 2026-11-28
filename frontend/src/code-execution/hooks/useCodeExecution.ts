import { useState, useCallback } from "react";
import {
  runCode,
  type ExecutionResult,
  type RunCodeParams,
} from "../services/execution.service";

interface UseCodeExecutionState {
  result: ExecutionResult | null;
  isRunning: boolean;
  statusMessage: string | null;
  error: string | null;
}

export function useCodeExecution() {
  const [state, setState] = useState<UseCodeExecutionState>({
    result: null,
    isRunning: false,
    statusMessage: null,
    error: null,
  });

  const execute = useCallback(async (params: RunCodeParams) => {
    setState({
      result: null,
      isRunning: true,
      statusMessage: null,
      error: null,
    });

    try {
      const result = await runCode({
        ...params,
        onStatus: (message) => {
          setState((prev) =>
            prev.isRunning ? { ...prev, statusMessage: message } : prev,
          );
        },
      });
      setState({
        result,
        isRunning: false,
        statusMessage: null,
        error: null,
      });
    } catch (err) {
      setState({
        result: null,
        isRunning: false,
        statusMessage: null,
        error: err instanceof Error ? err.message : "Error desconocido",
      });
    }
  }, []);

  const reset = useCallback(() => {
    setState({
      result: null,
      isRunning: false,
      statusMessage: null,
      error: null,
    });
  }, []);

  return { ...state, execute, reset };
}
