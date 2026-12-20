// @DOC Declares config/workspace-layout.json, the default tile layout { main, side } for new workspaces.
// Loaded by the config loader into this.config.layout / ß.config.workspaces.layout.
// `main` is the editor area height (%) above the bottom panel (0 = full-screen bottom/terminal panel);
// `side` is the filetree width (%) beside the pad when the editor area is visible.

function isPercent(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

// Must return exact boolean `true` for an accepted value (config loader contract).
export function validate(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    return isPercent(value.main) && isPercent(value.side);
}

export default function () {
    return {
        file: "workspace-layout.json",
        defaults: { main: 80, side: 20 },
        validate,
    };
}
