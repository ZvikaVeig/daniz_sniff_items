import { config } from "../config";
import { crm } from "./crm";
import { getAppSetting, setAppSetting } from "./db";

// Switch + settings of the Telegram bot. They live in the CRM (Buyer page, "בוט טלגרם") and are read before every message.
// Scanning and saving items to the CRM never stop - only the Telegram messages follow these settings.
export interface BotSettings {
  enabled: boolean;
  watch_alerts: boolean;
  batch_alerts: boolean;
  daily_digest: boolean;
  batch_size: number;
  good_score: number;
  digest_top: number;
  quiet_from: string; // "HH:MM" Israel time or ""
  quiet_to: string;
}

const KEY = "bot_settings";
const TTL_MS = 60_000;

// Used until the CRM answered for the first time (same as before the switch existed)
export function envDefaults(): BotSettings {
  return {
    enabled: true, watch_alerts: true, batch_alerts: true, daily_digest: true,
    batch_size: config.batchAlertSize, good_score: config.goodScore, digest_top: config.dailyDigestTop, quiet_from: "", quiet_to: "",
  };
}

function sanitize(o: any): BotSettings {
  const d = envDefaults();
  const b = (v: any, x: boolean) => (typeof v === "boolean" ? v : x);
  const n = (v: any, x: number, min: number, max: number) => { const r = Math.round(Number(v)); return Number.isFinite(r) ? Math.max(min, Math.min(max, r)) : x; };
  const t = (v: any) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : "");
  return {
    enabled: b(o?.enabled, d.enabled), watch_alerts: b(o?.watch_alerts, d.watch_alerts),
    batch_alerts: b(o?.batch_alerts, d.batch_alerts), daily_digest: b(o?.daily_digest, d.daily_digest),
    batch_size: n(o?.batch_size, d.batch_size, 1, 500), good_score: n(o?.good_score, d.good_score, 0, 100),
    digest_top: n(o?.digest_top, d.digest_top, 1, 20), quiet_from: t(o?.quiet_from), quiet_to: t(o?.quiet_to),
  };
}

let cache: { at: number; value: BotSettings } | null = null;

// The CRM answer to "ingest" also carries the settings - use it so the cache is always fresh during a scan
export function rememberBotSettings(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const value = sanitize(raw);
  cache = { at: Date.now(), value };
  setAppSetting(KEY, JSON.stringify(value));
}

// If the CRM can't be reached, the LAST KNOWN settings are used (so "off" stays off); first ever run: env defaults
export async function getBotSettings(): Promise<BotSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const r = await crm("bot_settings", {});
    rememberBotSettings(r.bot);
    if (cache) return cache.value;
  } catch (e) {
    console.error("[bot-settings]", (e as Error).message);
  }
  if (cache) return cache.value;
  const raw = getAppSetting(KEY);
  let value = envDefaults();
  if (raw) { try { value = sanitize(JSON.parse(raw)); } catch { /* defaults */ } }
  cache = { at: Date.now() - TTL_MS + 15_000, value }; // retry the CRM in 15 seconds
  return value;
}

// Is "now" (Israel time) inside the quiet hours? from > to means over midnight (22:00-07:00)
export function inQuietHours(s: BotSettings, now = new Date()): boolean {
  if (!s.quiet_from || !s.quiet_to || s.quiet_from === s.quiet_to) return false;
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: config.dailyDigestTimezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  return s.quiet_from < s.quiet_to ? hm >= s.quiet_from && hm < s.quiet_to : hm >= s.quiet_from || hm < s.quiet_to;
}
