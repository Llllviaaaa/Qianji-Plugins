export interface PluginConfig {
  autoHintTokens?: number;
  maxSpanChars?: number;
  captureAttempts?: boolean;
}

export const SETTINGS_ID = "billion-context";
export const bounds = {
  autoHintTokens: { fallback: 80_000, min: 8_000, max: 2_000_000 },
  maxSpanChars: { fallback: 120_000, min: 4_000, max: 500_000 },
} as const;

export function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
const bound = (value: unknown, { fallback, min, max }: { fallback: number; min: number; max: number }) => bounded(value, fallback, min, max);

export function normalizeConfig(config: PluginConfig = {}): Required<PluginConfig> {
  return {
    autoHintTokens: bound(config.autoHintTokens, bounds.autoHintTokens),
    maxSpanChars: bound(config.maxSpanChars, bounds.maxSpanChars),
    captureAttempts: config.captureAttempts !== false,
  };
}
