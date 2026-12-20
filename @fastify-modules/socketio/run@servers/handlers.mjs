// @DOC Loads and registers socket event handlers per module
import { socketGate } from "../include/socketGate.mjs";
import { wrapSocketHandler } from "../include/shutdownGate.mjs";
import fs from "node:fs/promises";
import path from "node:path";

let socketiers = {};
const loader = "socket";
export async function init() {
    socketiers = {};

    for (const module of ß.ModuleManager.listModules()) {
        const context = ß.ModuleManager.getModuleContext(module);
        if (context.folders.includes(loader)) {
            const socketdir = path.join(context.repository, context.collection, module, loader);

            const entries = await fs.readdir(socketdir);

            const files = (
                await Promise.all(
                    entries.map(async (entry) => {
                        const entryPath = path.join(socketdir, entry);
                        const stats = await fs.stat(entryPath);
                        return stats.isFile() ? entry : null;
                    }),
                )
            ).filter(Boolean);
            const base = path.join(context.repository, context.collection, module, loader);

            for (const file of files) {
                const p = path.join(base, file);

                const channel = file.split(".")[0];
                const imports = await ß.import.call({ module: "socketio" }, p);
                const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);

                if (!socketiers[module]) socketiers[module] = {};
                if (!socketiers[module][channel]) socketiers[module][channel] = imports.default.bind(context);
                else this.err("Already defined", module, channel);
            }
        }
    }
}

export default async function ({ sid }) {

    const socket = ß.io.sockets.sockets.get(sid);

    const _id = socket.data._id || null;
    const lang = socket.data.lang || ß.DEFAULT_LANG;
    const translate = ß.translator(lang);

    if (typeof socket.data.eventcount !== "number") socket.data.eventcount = 0;

    // socket file handlers — init all module/channel definitions in parallel

    const inits = [];
    for (const module in socketiers)
        for (const channel in socketiers[module])
            inits.push(
                socketiers[module][channel]({ sid, _id, lang, translate }).then((definition) => ({ module, channel, definition })),
            );

    const results = await Promise.all(inits);

    for (const { module, channel, definition } of results) {
        if (definition.on) {
            const handlers = definition.on();
            for (const f in handlers) {
                const eventName = module + ":" + channel + ":" + f;
                const identifier = "socket-handler " + sid + "|" + _id + " " + eventName;
                const fun = handlers[f];
                if (!ß.isFunction(fun)) return this.error("Function type required, mismatch in " + module + " " + channel + " handlers " + f + " - is not a function.");

                Object.defineProperty(fun, "name", { value: identifier });

                // The ONE wrapper (include/shutdownGate.mjs): refuses new operations once
                // the process is leaving and counts admitted ones for the drain phase.
                socket.on(eventName, wrapSocketHandler({
                    socket, fun, identifier, gate: socketGate,
                    isFunction: ß.isFunction, isObject: ß.isObject,
                    translate: (text) => ß.translate(socket.data.lang || ß.DEFAULT_LANG, text),
                    onError: (err, args) => {
                        this.error("Error in " + identifier, "Args:", ...args);
                        đ(err);
                        socket.emit(
                            "error",
                            ß.translate(socket.data.lang || ß.DEFAULT_LANG, "##&en An error has been catched. ##&hu Hiba történt. ##") + " " + module + ":" + channel + ":" + f,
                        );
                        socket.emit("error", err.toString());
                    },
                }));
            }
        }
    }
}
