// @DOC Builder thread definition

export default function () {
    return {
        builder: {
            // Production: a true task — build everything, signal ready, exit 0
            // (the framework exits task threads at ready; nothing long-lived
            // remains, and ~1.6GB peak / ~475MB retained RSS is released).
            // Development: a service — it hosts the long-lived Vite dev server
            // (module@builder bootstep 8000), so it must stay up and be
            // respawned on crash. NODE_ENV is the same mode authority ß.MODE
            // uses, and it is identical in the master and every child.
            lifecycle: process.env.NODE_ENV === "production" ? "task" : "service",
            logging_prefix: "Ⓑ",
            roles: {
                builder: {},
            },
        },
    };
}
