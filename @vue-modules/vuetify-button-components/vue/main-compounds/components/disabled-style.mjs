// @DOC Derive disabled-button classes and inline colors from the active theme.
import "./disabled-style.css";

const DISABLED_BUTTON_CLASS = "framework-disabled-button";

function rgbFromHex(color) {
    if (typeof color !== "string") return null;

    const hex = color.trim().replace(/^#/, "");
    const normalized = hex.length === 3
        ? hex.split("").map((value) => value + value).join("")
        : hex;

    if (!/^[0-9a-f]{6}$/i.test(normalized)) return null;

    return [
        Number.parseInt(normalized.slice(0, 2), 16),
        Number.parseInt(normalized.slice(2, 4), 16),
        Number.parseInt(normalized.slice(4, 6), 16),
    ];
}

function rgba(color, alpha) {
    const rgb = rgbFromHex(color);
    if (!rgb) return null;
    return `rgba(${rgb.join(", ")}, ${alpha})`;
}

export function disabledButtonClass(theme = {}, disabled = true) {
    const colors = theme.colors || {};
    if (!disabled) return "";
    return colors["disabled-button"] || colors.disabledButton ? DISABLED_BUTTON_CLASS : "";
}

export function disabledStyle(theme = {}) {
    const colors = theme.colors || {};
    const color = colors["disabled-button"] || colors.disabledButton || colors.disabled;
    const hasCustomDisabledButton = colors["disabled-button"] || colors.disabledButton;
    const alpha = hasCustomDisabledButton ? 0.72 : 0.3;

    return {
        backgroundColor: rgba(color, alpha) || `rgba(var(--v-theme-disabled), ${alpha})`,
        color: hasCustomDisabledButton ? "rgba(var(--v-theme-on-disabled-button), 0.68)" : undefined,
        opacity: 1,
    };
}
