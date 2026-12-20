// @DOC Reads and converts documentation to HTML
import showdown from "showdown";
import { promises as fs } from "fs";
import path from "path";
const documentationPath = path.join(ß.RUNTIME.documentation, "DOCUMENTATION.md");

const converter = new showdown.Converter({
    tables: true,
    strikethrough: true, // Optional: recommended for a more "GitHub-like" feel
});
showdown.setFlavor("github");

export default async function ({ lang, tag }) {
    let md = "";
    try {
        md = await fs.readFile(documentationPath, "utf8");
    } catch (err) {
        if (err.code === "ENOENT") {
            this.notice("DOCUMENTATION.md not yet generated");
        } else {
            this.error(`Failed to read DOCUMENTATION.md: ${err.message}`);
            đ(err);
        }
    }

    const assets = await this.run.assets();

    // Generate HTML template
    function generateHTML(md) {
        const { css, logo } = assets;
        return `
<!DOCTYPE html>
<html lang="${lang}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Manual - ${ß.HOSTNAME}</title>
    <style>
        ${css}
        .markdown-body {
            box-sizing: border-box;
            min-width: 200px;
            max-width: 980px;
            margin: 0 auto;
            padding: 45px;
        }
        @media (max-width: 767px) {
            .markdown-body { padding: 15px; }
        }
        .center-content {
            display: flex;
            flex-direction: column;
            align-items: center;
            text-align: center;
        }
    </style>
</head>
<body>
    <div class="center-content">
        ${logo}
        <p>${ß.BUILD_VERSION} ${ß.now()}</p>
    </div>
    <article class="markdown-body">
        ${converter.makeHtml(md)}
    </article>
</body>
</html>`;
    }

    //const md = await generateDoc();

    const html = generateHTML(md);

    return { html, md };
}
