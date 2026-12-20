// @DOC Extracts MDI icon names from CSS for autocomplete
import fs from "fs/promises";
const cssFilePath = ß.RUNTIME.root + "/vue/node_modules/@mdi/font/css/materialdesignicons.css";

export default async function getMdiIconsFromCss() {
    try {
        const cssContent = await fs.readFile(cssFilePath, "utf8");
        const iconRegex = /\.mdi-([a-zA-Z0-9-]+)::before/g;

        const icons = [];
        const matches = cssContent.matchAll(iconRegex);

        for (const match of matches) if (match[1]) icons.push(`mdi-${match[1]}`);

        if (icons.length === 0) {
            this.err(cssFilePath + " can not be used to extract mdi icons.");
            return { icons: [] };
        }
        // 6. Return the result in the requested format
        return { icons };
    } catch (error) {
        đ(error);
        return { icons: [] };
    }
}
