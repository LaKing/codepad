// @DOC Standard light theme color palette
import { colors, rowColorsLight } from "../common.mjs";

export default {
    dark: false,
    colors: {
        ...colors,
        ...rowColorsLight,
        // custom
        backdrop: "#EEE",
        zeroline: "#000712", // behind the background
        shade: "#DDD",
        alternative: "#00458B",
        orange: "#C76E00",
    },
};
