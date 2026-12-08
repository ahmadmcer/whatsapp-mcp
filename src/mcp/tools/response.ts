export interface ToolTextResult {
  [key: string]: unknown;
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
}

export function jsonToolResult(data: unknown): ToolTextResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

export function toolErrorResult(actionLabel: string, err: unknown): ToolTextResult {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text", text: `${actionLabel}: ${message}` }],
  };
}

export async function runToolAction<T>(
  actionLabel: string,
  fn: () => Promise<T> | T
): Promise<ToolTextResult> {
  try {
    const result = await fn();
    return jsonToolResult(result);
  } catch (err) {
    return toolErrorResult(actionLabel, err);
  }
}
