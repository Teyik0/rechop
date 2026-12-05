const BROWSERS = [
  ["Edg/", "Edge"],
  ["EdgiOS/", "Edge"],
  ["FxiOS/", "Firefox"],
  ["Firefox/", "Firefox"],
  ["CriOS/", "Chrome"],
  ["Chrome/", "Chrome"],
  ["Safari/", "Safari"],
] as const;
const SYSTEMS = [
  ["iPhone", "iOS"],
  ["iPad", "iPadOS"],
  ["Android", "Android"],
  ["Mac OS X", "macOS"],
  ["Windows", "Windows"],
  ["Linux", "Linux"],
] as const;

export const MOBILE = /iPhone|iPad|Android/u;

export const device = (
  agent: string | null | undefined,
  unknown = "Unknown device",
) =>
  [BROWSERS, SYSTEMS]
    .map((list) => list.find(([needle]) => agent?.includes(needle))?.[1])
    .filter(Boolean)
    .join(" · ") || unknown;
