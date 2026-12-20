// @DOC Rendering values for the 12 predefined terminal tab colours (keys mirror fun/tabColors.mjs)
// Only these keys are ever applied — an unknown key coming off the wire renders as an uncoloured tab.
export const TAB_COLORS = [
    { key: "red", label: "Red", hex: "#E53935", text: "#ffffff" },
    { key: "pink", label: "Pink", hex: "#D81B60", text: "#ffffff" },
    { key: "purple", label: "Purple", hex: "#8E24AA", text: "#ffffff" },
    { key: "indigo", label: "Indigo", hex: "#3949AB", text: "#ffffff" },
    { key: "blue", label: "Blue", hex: "#1E88E5", text: "#ffffff" },
    { key: "cyan", label: "Cyan", hex: "#00ACC1", text: "#ffffff" },
    { key: "teal", label: "Teal", hex: "#00897B", text: "#ffffff" },
    { key: "green", label: "Green", hex: "#43A047", text: "#ffffff" },
    { key: "lime", label: "Lime", hex: "#C0CA33", text: "#000000" },
    { key: "yellow", label: "Yellow", hex: "#FDD835", text: "#000000" },
    { key: "orange", label: "Orange", hex: "#FB8C00", text: "#000000" },
    { key: "brown", label: "Brown", hex: "#6D4C41", text: "#ffffff" },
];

const byKey = Object.fromEntries(TAB_COLORS.map((color) => [color.key, color]));

export function tabColor(key) {
    return (key && byKey[key]) || null;
}
