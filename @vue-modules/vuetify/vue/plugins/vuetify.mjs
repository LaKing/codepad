// @DOC Creates Vuetify instance with themes and locales
import { createVuetify } from "vuetify";
import "vuetify/styles";
import "@mdi/font/css/materialdesignicons.css";
import ß from "@/boilerplate/boilerplate.mjs";

import * as themes from "@/theme-compounds.mjs";
import { getStoredTheme } from "@/vuetify-themes/themeStorage.mjs";

// Theme is shared across all Boilerplate apps on the same parent domain
// via a `.example.com` cookie (see vuetify-themes/themeStorage.mjs).
// Falls back to localStorage for hosts without a parent (localhost,
// single-label) and finally to the first declared theme.
const defaultTheme = getStoredTheme() || Object.keys(themes)[0];

import { en, hu } from "vuetify/locale";

// https://vuetifyjs.com/en/introduction/why-vuetify/#feature-guides
export default createVuetify({
    locale: {
        locale: ß.lang,
        fallback: "en",
        messages: { en, hu },
    },
    theme: {
        defaultTheme,
        themes,
        transition: true,
    },
});
