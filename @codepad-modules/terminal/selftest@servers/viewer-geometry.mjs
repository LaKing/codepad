// @DOC Regression test for the client half of the geometry contract, through the REAL vue/Terminal.vue script.
// Terminal.vue cannot be imported outside a browser build, so its <script setup> is read from disk and run with
// stand-ins for Vue, the DOM, the fit addon and the socket transport; its own ./*.mjs imports are the real files.
// Server side: the real socket handler and store, with `cat` in a PTY. No name of the implementation is used
// here, so the same assertions run against any version of the component.
import fs from "node:fs";
import headless from "@xterm/headless";
import unicode11 from "@xterm/addon-unicode11";
import socketHandler from "../socket/Terminal.mjs";

const { Terminal } = headless;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const source = fs.readFileSync(new URL("../vue/Terminal.vue", import.meta.url), "utf8");

// The packages Terminal.vue imports; the names each may take from them are all in `names` below. xterm itself is
// @xterm/headless, the only build this module installs. Anything else is an error, never a silent skip.
const PACKAGES = ["vue", "@xterm/xterm", "@xterm/addon-fit", "@xterm/addon-web-links", "@xterm/addon-unicode11", "@/socketio-client/Client.mjs"];

async function component() {
    const found = /<script setup>([\s\S]*?)<\/script>/.exec(source);
    if (!found) throw new Error("viewer-geometry: no <script setup> in Terminal.vue");
    let script = found[1];
    const own = {}, taken = [];
    for (const [line, what, from] of [...script.matchAll(/^import (?:([^;"]*?) from )?"([^"]+)";$/gm)]) {
        if (from.startsWith("./")) Object.assign(own, await import(new URL("../vue/" + from.slice(2), import.meta.url)));
        else if (!PACKAGES.includes(from) && !from.endsWith(".css")) throw new Error(`viewer-geometry: Terminal.vue imports ${from}, which has no stand-in here`);
        if (what) taken.push(...what.replace(/[{}]/g, "").split(",").map((n) => n.trim().split(" as ").pop()).filter(Boolean));
        script = script.replace(line, "");
    }
    if (/^\s*import\s/m.test(script)) throw new Error("viewer-geometry: an import of Terminal.vue was not recognised");
    const names = ["ref", "watch", "computed", "inject", "onMounted", "onUnmounted", "Terminal", "FitAddon", "WebLinksAddon", "Unicode11Addon", "Socket",
        "defineProps", "defineEmits", "defineExpose", "window", "document", "navigator", "ResizeObserver", ...Object.keys(own)];
    const unmapped = taken.filter((n) => !names.includes(n));
    if (unmapped.length) throw new Error("viewer-geometry: no stand-in for " + unmapped);
    const run = new Function(...names, script);
    return (env) => run(...names.map((n) => own[n] ?? env[n]));
}

export default async function () {
    const sockets = ß.io?.sockets?.sockets;
    if (!sockets || typeof sockets.set !== "function") return ß.selftest.skip("no socket.io on this thread; the terminal's viewers are sockets");
    const store = this.store.TerminalSessions;
    const mount = await component();
    const prefix = "selftest-viewer-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const sids = new Set(), sessions = new Set(), failures = [];

    // One browser page with one terminal pane.
    const page = async (sessionId, workspace, cols, rows, { hidden = false, active = true } = {}) => {
        const sid = `${sessionId}-${sids.size}`;
        sids.add(sid);
        const listeners = new Map(), unmounts = [], watches = [];
        const p = { sid, cols, rows, sent: [], refused: [], data: "", resized: 0, drop: () => false, answer: (op, r, cb) => cb(r) };
        const server = { data: { workspace }, on() {}, emit: (event, payload) => setImmediate(() => {
            const e = event.split(":").pop();
            if (e === "data") p.data += payload.data;
            if (e === "resized") p.resized++;
            listeners.get(e)?.(payload);
        }) };
        sockets.set(sid, server);
        p.bind = (ws) => (server.data.workspace = ws);
        p.ops = (await socketHandler.call({ store: this.store, fun: this.fun, error: (e) => p.refused.push(e) }, { sid })).on();
        const socket = { connected: true };
        const $socket = {
            on: (e, f) => listeners.set(e, f), off: (e) => listeners.delete(e),
            emit: async (e, d, cb) => {
                p.sent.push(e);
                if (p.drop(e)) return;
                const r = await p.ops[e](d);
                if (cb) setImmediate(() => p.answer(e, r, cb));
            },
        };
        const document = Object.assign(new EventTarget(), { hidden, visibilityState: hidden ? "hidden" : "visible" });
        const container = { addEventListener() {}, offsetParent: {}, getBoundingClientRect: () => ({ width: p.cols * 8, height: p.rows * 16 }) };
        const props = { sessionId, cwd: null, shell: "cat", title: null, showHeader: false, active };
        let observe = () => {}, first = true;
        const stop = mount({
            ref: (value) => { const r = { value: first ? container : value }; first = false; return r; },
            watch: (get, f) => watches.push([get, f]), computed: (f) => ({ get value() { return f(); } }), inject: () => null,
            onMounted: (f) => f(), onUnmounted: (f) => unmounts.push(f), Socket: () => ({ $socket, socket, connection: async () => {} }),
            defineProps: () => props, defineEmits: () => () => {}, defineExpose() {}, document, window: { location: { origin: "https://x" } }, navigator: { platform: "Linux" },
            Terminal: class extends Terminal { constructor(o) { super({ ...o, logLevel: "off" }); p.term = this; } open() {} attachCustomKeyEventHandler() {} },
            FitAddon: class { activate() {} dispose() {} proposeDimensions() { return { cols: p.cols, rows: Math.max(p.rows, 1) }; } },
            WebLinksAddon: class { activate() {} dispose() {} }, Unicode11Addon: unicode11.Unicode11Addon,
            ResizeObserver: class { constructor(f) { observe = () => { if (!document.hidden) f([]); }; } observe() {} disconnect() { observe = () => {}; } },
        });
        void stop;
        await new Promise(setImmediate); // the component awaits its connection before it creates the terminal
        if (!p.term || !unmounts.length) throw new Error("viewer-geometry: Terminal.vue's script did not mount a terminal");
        p.size = (c, r) => { p.cols = c; p.rows = r; observe(); };
        p.observe = () => observe();
        p.show = (on) => { document.hidden = !on; document.visibilityState = on ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); };
        p.activate = (on) => { props.active = on; for (const [get, f] of watches) f(get()); };
        p.close = () => { if (!p.closed) { p.closed = true; unmounts.forEach((f) => f()); } };
        return p;
    };

    // Each case has its own workspace and session, so they run side by side.
    const tasks = [];
    const test = (name, body) => tasks.push((async () => {
        const workspace = `${prefix}-${tasks.length}`, id = `${workspace}:term:1`, pages = [];
        sessions.add(id);
        const open = async (...a) => { const p = await page(id, workspace, ...a); pages.push(p); return p; };
        const size = () => { const s = store.get(id); return s ? `${s.cols}x${s.rows}` : "no session"; };
        // The PTY-side size and the visible pane's xterm must both reach `want` within `ms`.
        const settles = async (what, want, p, ms = 1500) => {
            const got = () => [size(), ...(p ? [`${p.term?.cols}x${p.term?.rows}`] : [])];
            for (const end = Date.now() + ms; Date.now() < end && got().some((g) => g !== want); ) await sleep(25);
            if (got().some((g) => g !== want)) throw new Error(`${what}: session/xterm ${got().join("/")}, expected ${want}`);
        };
        const ok = (c, what) => { if (!c) throw new Error(what); };
        try { await body({ id, workspace, open, size, settles, ok }); }
        catch (e) { failures.push(`${name}: ${e.message}`); }
        finally { pages.forEach((p) => p.close()); }
    })());

    // --- an unseen viewer withdraws, stays attached for output, and counts again when seen --------------------
    for (const [name, away, back] of [
        ["hidden document", (b) => b.show(false), (b) => b.show(true)],
        ["inactive pane", (b) => b.activate(false), (b) => b.activate(true)],
        ["collapsed pane", (b) => b.size(80, 0), (b) => b.size(80, 20)],
    ]) test("M1 " + name, async ({ id, open, settles, ok }) => {
        const a = await open(160, 40); await settles("alone", "160x40", a);
        const b = await open(80, 20); await settles("both seen", "80x20", a);
        away(b); await settles("one unseen", "160x40", a);
        a.size(170, 45); await settles("the seen one grows", "170x45", a);
        store.write(id, "still-here\r", a.sid); await sleep(150);
        ok(b.data.includes("still-here"), "the unseen viewer lost the output");
        back(b); await settles("seen again, same size as before", "80x20", a);
    });
    test("M1 attached while hidden", async ({ open, settles }) => {
        const a = await open(160, 40); await settles("alone", "160x40", a);
        await open(80, 20, { hidden: true }); await sleep(400); await settles("hidden page attached", "160x40", a);
    });
    test("policy: minimum over seen viewers; nobody seen keeps the size", async ({ open, settles, ok }) => {
        const a = await open(160, 40), b = await open(180, 30); await settles("two seen", "160x30", a);
        const before = a.resized;
        b.show(false); a.show(false); await sleep(400); await settles("nobody seen", "160x30", a);
        a.show(true); b.show(true); await sleep(400); await settles("both back", "160x30", a);
        ok(a.resized === before, "hiding and showing everybody resized the terminal");
    });

    // --- a report counts only once the server accepted it -------------------------------------------------------
    test("M2 dropped report", async ({ open, settles }) => {
        const a = await open(120, 40); await settles("alone", "120x40", a);
        let n = 0; a.drop = (op) => op === "resize" && !n++;
        a.size(100, 30); await settles("lost once, no further event", "100x30", a, 5000);
    });
    test("M2 refused report", async ({ workspace, open, settles, ok }) => {
        const a = await open(120, 40); await settles("alone", "120x40", a);
        a.bind("elsewhere"); a.size(100, 30); await sleep(250); ok(a.refused.length === 1, `expected one refusal, got ${a.refused.length}`);
        a.bind(workspace); await settles("refused once, no further event", "100x30", a, 4000);
    });
    test("M2 stale answer", async ({ open, settles, ok }) => {
        const a = await open(120, 40); await settles("alone", "120x40", a);
        const late = []; a.answer = (op, r, cb) => (op === "resize" ? late.push(cb) : cb(r));
        a.size(100, 30); await sleep(300); a.size(90, 25); await settles("newest report", "90x25", a);
        for (let i = 0; i < 40 && late.length < 2; i++) await sleep(25);
        const sent = a.sent.length;
        late[1]?.({ success: true }); late[0]?.({ error: "late refusal of the older report" });
        a.observe(); await sleep(1500);
        ok(a.sent.length === sent, "an answer to an older report caused another one");
    });
    test("M2 no loop beside a smaller viewer", async ({ open, settles, ok }) => {
        const a = await open(160, 40); await open(80, 20); await settles("both", "80x20", a);
        a.size(170, 45); await sleep(400); const sent = a.sent.length;
        for (let i = 0; i < 5; i++) { a.observe(); await sleep(100); }
        ok(a.sent.length === sent, `${a.sent.length - sent} repeated reports of an unchanged size`);
    });

    // --- leaving -------------------------------------------------------------------------------------------------
    test("M3 detach after a workspace change", async ({ id, open, settles, ok }) => {
        const a = await open(160, 40); await settles("alone", "160x40", a);
        const b = await open(80, 20); await settles("both", "80x20", a);
        b.bind("elsewhere"); b.close(); await settles("the smaller viewer left", "160x40", a);
        ok(store.get(id).viewers === 1, `${store.get(id).viewers} viewers are left`);
        ok(!b.refused.length, "leaving was refused: " + b.refused);
        for (const [op, args] of [["attach", {}], ["write", { data: "x" }], ["resize", { cols: 10, rows: 5 }], ["get", {}], ["pull", {}], ["setTitle", { title: "x" }], ["destroy", {}], ...(b.ops.withdraw ? [["withdraw", {}]] : [])])
            ok((await b.ops[op]({ sessionId: id, ...args }))?.error, `${op} was accepted from another workspace`);
        const unknown = JSON.stringify(await b.ops.detach({ sessionId: "nobody:term:9" }));
        ok(unknown === JSON.stringify(await b.ops.detach({ sessionId: id })), "detach reveals whether a session exists");
        ok(store.get(id).viewers === 1, "a detach removed another socket's viewer");
    });
    test("M2 no retry after leaving", async ({ open, settles, ok }) => {
        const a = await open(120, 40), b = await open(100, 30); await settles("both", "100x30", a);
        b.bind("elsewhere"); b.size(90, 25); await sleep(250); b.close(); const sent = b.sent.length;
        await sleep(2500); ok(b.sent.length === sent && b.refused.length === 1, `kept sending after unmount: ${b.sent.slice(sent)}; refusals ${b.refused.length}`);
    });
    test("unmounted before its attach", async ({ id, open, settles, ok }) => {
        const a = await open(160, 40); await settles("alone", "160x40", a);
        const b = await open(80, 20); b.close(); await sleep(400);
        ok(store.get(id).viewers === 1, "a pane that is gone still attached");
    });

    try {
        await Promise.all(tasks);
    } finally {
        await sleep(100);
        for (const id of sessions) store.destroy(id);
        for (const sid of sids) sockets.delete(sid);
    }
    if (failures.length) throw new Error(`viewer-geometry: ${failures.length} of ${tasks.length} cases failed\n  ${failures.join("\n  ")}`);
}
