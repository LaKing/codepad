// @DOC Loads logo and CSS from static dir
import { promises as fs } from "fs";
import path from "path";

let logo = "";
let css = "";

export async function init() {
    const staticDir = path.join(this.repository, this.collection, this.module, "static");

    // Read logo file
    try {
        const svgPath = path.join(staticDir, "logo.svg");
        logo = await fs.readFile(svgPath, "utf8");
    } catch {
        try {
            const pngPath = path.join(staticDir, "logo.png");
            const pngBuffer = await fs.readFile(pngPath);
            logo = `<img src="data:image/png;base64,${pngBuffer.toString("base64")}" alt="Logo">`;
        } catch {
            this.log("No logo file found in static directory");
        }
    }

    // Read CSS file
    try {
        const cssPath = path.join(staticDir, "markdown.css");
        css = await fs.readFile(cssPath, "utf8");
    } catch {
        this.log("No markdown.css file found in static directory");
    }
}

export default async function () {
    return {
        logo,
        css,
    };
}
