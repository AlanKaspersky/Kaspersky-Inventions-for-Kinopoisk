export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isProfileId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]*$/.test(value);
}

export function isProfileAlias(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_.-]+$/.test(value) &&
    /[A-Za-z0-9]/.test(value) && !/^[0-9]+$/.test(value);
}

export function isWorkId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
