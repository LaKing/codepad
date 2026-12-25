// @DOC Starts Vite dev server with HMR for development
import path from "node:path";

import { createServer } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";

import vue from "@vitejs/plugin-vue";
import vuetify, { transformAssetUrls } from "vite-plugin-vuetify";


export default async function ({ buildname, root, lang, ...args }) {
    if (!ß.VITE_SERVE) return;
  	
    const constants = await this.build({ serve: true, buildname, root, lang, ...args });

    const hostname = ß.VITE_SERVE_BUILDNAME ? `${ß.VITE_SERVE_BUILDNAME}.${ß.HOSTNAME}` : ß.HOSTNAME;

    // The dev server is reached by a BROWSER typing the address — a party
    // outside the instance — so it is a fixed, per-instance-configured port,
    // not a dynamically acquired one. `strictPort` keeps a clash loud. Entry
    // VITE_PORT > env VITE_PORT > 9000, resolved by the master; two development
    // instances on one host each declare their own.
    const vitePort = ß.VITE_PORT;

    const config = {
        root,
        plugins: [
            { name: "bp-runtime", transformIndexHtml: await this.runtimeTransform(buildname) },
            basicSsl(),
            vue({
                template: { transformAssetUrls },
            }),
            // Same buildroot rule as run@builder/build.mjs — pass the realpath'd `root`,
            // never a fresh join off ß.RUNTIME.root, or symlinked project paths yield module === "..".
            this.sourceInfo(root),
            this.detaggerPlugin(lang),
            vuetify({
                autoImport: true,
            }),
        ],
        resolve: {
            alias: {
                "@": root,
            },
            preserveSymlinks: true,
        },
        define: {
            ß_BOILERPLATE: JSON.stringify(constants),
        },
        preserveSymlinks: true,
        cacheDir: path.resolve(ß.RUNTIME.temporary, "vue-serve"),
        server: {
            fs: {
                strict: false, // Ensures Vite can access files outside the root
            },
            sourcemap: ß.DEV && ß.DEBUG,
            port: vitePort,
            strictPort: true,
            https: true,
            host: ß.DEFAULT_LISTENER_HOST,
            hmr: {
                port: vitePort,
                host: hostname,
                clientPort: vitePort,
            },
            cors: {
                origin: "https://" + ß.HOSTNAME + ":" + vitePort,
                methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"], // Allow all common methods
                credentials: true, // Allow credentials (if needed)
            },
            proxy: {
                "^/([a-zA-Z0-9-]+).(jpg|gif|png|pdf|json|mp3|mp4|wav|avi|ogg|ico|svg|webp)$": {
                    target: "https://" + ß.HOSTNAME + ß.PUBLIC_PORT_SUFFIX,
                    changeOrigin: true,
                    secure: false,
                    ws: true,
                },
                "/logos": {
                    target: "https://" + ß.HOSTNAME + ß.PUBLIC_PORT_SUFFIX,
                    changeOrigin: true,
                    secure: false,
                },
                "/bg": {
                    target: "https://" + ß.HOSTNAME + ß.PUBLIC_PORT_SUFFIX,
                    changeOrigin: true,
                    secure: false,
                },
            },
        },
        logLevel: "silent",
    };

    try {
        const server = await createServer(config);
        await server.listen(); // Start the server

        server.printUrls(); // This will log the URLs where the server is available
    } catch (err) {
        this.error("Error during Vite serve", buildname, lang);
        đ(err);
    }
    this.ntc("Vite serve", buildname, lang, root, "completed successfully!");
}
