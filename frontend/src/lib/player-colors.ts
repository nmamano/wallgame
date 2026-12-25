import type { PlayerId } from "../../../shared/domain/game-types";

export const PLAYER_COLORS = [
  "red",
  "blue",
  "green",
  "purple",
  "pink",
  "cyan",
  "brown",
  "gray",
] as const;

export const SELECTABLE_PLAYER_COLORS = [
  "red",
  "blue",
  "green",
  "purple",
  "pink",
  "cyan",
  "brown",
  "gray",
] as const;

export type PlayerColor = (typeof PLAYER_COLORS)[number];

export function resolvePlayerColor(value?: string | null): PlayerColor {
  if (!value || value === "default") {
    return "red";
  }
  return PLAYER_COLORS.includes(value as PlayerColor)
    ? (value as PlayerColor)
    : "red";
}

/** Resolves both seats' selected colors into one contrasting display pair. */
export function resolvePlayerColorPair(
  player1Value?: string | null,
  player2Value?: string | null,
): Record<PlayerId, PlayerColor> {
  const colors: Record<PlayerId, PlayerColor> = {
    1: resolvePlayerColor(player1Value),
    2: resolvePlayerColor(player2Value),
  };

  if (colors[1] === colors[2]) {
    colors[2] = colors[1] === "blue" ? "red" : "blue";
  }

  return colors;
}

// Color class mappings for Tailwind CSS
export const colorClassMap: Record<string, string> = {
  red: "text-red-600",
  blue: "text-blue-600",
  green: "text-green-600",
  purple: "text-purple-600",
  pink: "text-pink-600",
  cyan: "text-cyan-600",
  brown: "text-amber-700",
  gray: "text-gray-600",
};

// Display names for colors
export const colorDisplayNames: Record<string, string> = {
  red: "Red",
  blue: "Blue",
  green: "Green",
  purple: "Purple",
  pink: "Pink",
  cyan: "Cyan",
  brown: "Brown",
  gray: "Gray",
};

// Hex color values for displaying swatches
export const colorHexMap: Record<string, string> = {
  red: "#dc2626",
  blue: "#2563eb",
  green: "#16a34a",
  purple: "#9333ea",
  pink: "#ec4899",
  cyan: "#06b6d4",
  brown: "#b45309",
  gray: "#6b7280",
};
