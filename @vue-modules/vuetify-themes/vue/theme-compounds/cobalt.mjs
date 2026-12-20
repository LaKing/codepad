// @DOC Cobalt blue dark theme color palette
/*
https://www.colorxs.com/palette/hex/000712-001d45-003278-0047ab-005cde-1274ff-4592ff?scheme=monochromatic
The color palette consist of - 
000712 (~Rich Black) - zeroline
001D45 (~Space Cadet) - background
003278 (~Cool Black) - surface
0047AB (Cobalt Blue) - primary
005CDE (~Tang Blue) - surface-light
1274FF (~Blue (Crayola)) - 
4592FF (~Moroccan Blue) colors
*/

import { colors, rowColorsDark } from "../common.mjs";

export default {
    dark: true,
    colors: {
        ...colors,
        ...rowColorsDark,
        background: "#001D45",
        surface: "#003278", // 001245
        "surface-light": "#005CDE",
        "surface-variant": "#001D45", // used on tooltips
        "on-surface-variant": "#67B2FF",
        primary: "#0047AB", // Cobalt blue
        secondary: "#1274FF", // Lighter, secondary cobalt blue
        "secondary-darken-1": "#4592FF",

        // custom
        backdrop: "#00254b",
        zeroline: "#000712", // behind the background
        shade: "#002860", // an alternative to the background
        alternative: "#224980", // primary with little difference, less intense
        disabled: "#4B5563",
        "disabled-button": "#4c7ec4",//64748B
        orange: "#C76E00",
        highlighted: "#733B00",
        focused: "#A55A00",
    },
};
