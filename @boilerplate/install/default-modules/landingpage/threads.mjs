// @DOC Landingpage thread definition on port 8000
export default function () {
    return {
        landingpage: {
            lifecycle: "service",
            // Ⓟ for "Page" — Ⓛ belongs to login, and every prefix must be unique.
            logging_prefix: "Ⓟ",
            roles: {
                servers: { launcher: false, port: 8000, socket: false, build: "landingpage" },
            },
        },
    };
}
