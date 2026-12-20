// @DOC Standard dark theme color palette
import { colors, rowColorsDark } from "../common.mjs";

export default {
    dark: true,
    colors: {
        ...colors,
        ...rowColorsDark,
        // custom
        backdrop: "#222",
        zeroline: "#000712", // behind the background
        shade: "#161616",
        alternative: "#40458B",
        orange: "#C76E00",
    },
};
