const codes = ["cancelled", "container_gone", "outcome_unknown", "busy", "interrupted", "storage", "failure"] as const;
type Code = typeof codes[number];

export class CommandError extends Error {
  readonly code: Code;
  constructor(code: Code, message: string) {
    super(message);
    this.code = code;
  }

  override toString() { return this.message; }
}

export function commandError(error: unknown): CommandError {
  if (error instanceof CommandError) return error;
  if (error && typeof error === "object" && "version" in error && error.version === 1 &&
      "message" in error && typeof error.message === "string" && "code" in error) {
    const code = codes.find(code => code === error.code);
    if (code) return new CommandError(code, error.message);
  }
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return new CommandError("failure", message || "Command failed. Please retry.");
}
