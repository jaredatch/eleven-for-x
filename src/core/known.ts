/** Copies the facts that are known onto `facts`: an unset one never clears what is there. */
export function known<T extends object>(facts: T, more: Partial<T>): T {
  for (const [key, value] of Object.entries(more)) {
    if (value !== undefined) (facts as Record<string, unknown>)[key] = value;
  }
  return facts;
}
