// @DOC Daylight light theme color palette
import { colors, rowColorsLight } from "../common.mjs";

export default {
    dark: false,
    colors: {
        ...colors,
        ...rowColorsLight,
        background: "#CCC",
        surface: "#EEE",
        "surface-light": "#D0D0E9",
        primary: "#6200EE",
        secondary: "#03DAC6",
        // custom
        backdrop: "#EEE",
        zeroline: "#333", // behind the background
        shade: "#DDD",
        alternative: "#90F",
        orange: "#C76E00",
    },
};
