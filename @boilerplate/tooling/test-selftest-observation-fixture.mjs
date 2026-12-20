// @DOC Fixture of the test-selftest-observation-{runtime,alone,listeners,owners,cli}.mjs tests: a scratch application under the real module manager, loaders, context, selftest runner and database guard, with a stand-in for the MongoDB driver.
/* global ß */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import createContext from "../../@boilerplate-general/ambient-context/ß.context.mjs";
import isAsyncFunction from "../../@boilerplate-general/type-determination/ß.isAsyncFunction.mjs";
import isFunction from "../../@boilerplate-general/type-determination/ß.isFunction.mjs";
import isNumber from "../../@boilerplate-general/type-determination/ß.isNumber.mjs";
import isObject from "../../@boilerplate-general/type-determination/ß.isObject.mjs";
import isSyncFunction from "../../@boilerplate-general/type-determination/ß.isSyncFunction.mjs";
import registerFun from "../../@boilerplate-loaders/fun/module.mjs";
import registerHooks from "../../@boilerplate-loaders/hooks/module.mjs";
import registerRun from "../../@boilerplate-loaders/run/module.mjs";
import registerSelftest from "../../@boilerplate-loaders/selftest/module.mjs";
import createSelftest from "../../@boilerplate-loaders/selftest/ß.selftest.mjs";
import { createNamespaceGuard } from "../../@database-modules/db/include/namespaceGuard.mjs";
import { observedCall, observedRelease, observedThrough } from "../../@database-modules/db/include/observedRead.mjs";
import initThreads from "../core/init-threads.mjs";
import createModuleManager from "../core/module-manager.mjs";
import { discoverThreads } from "../core/thread-discovery.mjs";
import { readObservations } from "./selftest-observation.mjs";
import { writeFiles } from "./test-selftest-runner-fixture.mjs";

// Each test file runs the body that the current case gave it, so the case and its assertions stay together.
const TEST = "export default async function () {\n    return await globalThis.observedWorld.bodies[KEY]?.(this);\n}\n";
const test = (key) => TEST.replace("KEY", JSON.stringify(key));
export const CALL_SITE_LINE = 2;

export const FILES = {
    "x-modules/m/threads.mjs": 'export default () => ({ worker: { lifecycle: "service", roles: { servers: { build: "worker" } } } });\n',
    "x-modules/m/module.mjs": "export default async function () {\n    return {};\n}\n",
    // `next` is the name of the procedure to run: the source does not say which one.
    "x-modules/m/run/load.mjs":
        "export default async function ({ next } = {}) {\n    await new Promise((resolve) => setTimeout(resolve, 2));\n    return next === undefined ? this.fun.pure() : await this.run[next]();\n}\n",
    "x-modules/m/run/one.mjs": "export default async function () {\n    return 1;\n}\n",
    "x-modules/m/run/two.mjs": "export default async function () {\n    return 2;\n}\n",
    "x-modules/m/fun/pure.mjs": "export default function () {\n    return 0;\n}\n",
    "x-modules/m/hooks/ping.m.mjs": "export default async function () {\n    return { m: 1 };\n}\n",
    "x-modules/m/selftest@worker/a.mjs": test("m/a"),
    "x-modules/m/selftest@worker/b.mjs": test("m/b"),
    "x-modules/n/module.mjs": "export default async function () {\n    return {};\n}\n",
    "x-modules/n/run/other.mjs": "export default async function () {\n    return await ß.hooks.ping();\n}\n",
    "x-modules/n/selftest@worker/b.mjs": test("n/b"),
};

// The driver: rows in memory, a promise for each answer, and one pooled handle that the first operation opens and nothing closes.
const ROWS = new Map();
let pool = null;
const answer = async (value) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (value instanceof Error) throw value;
    return value;
};
const matches = (filter) => (row) => Object.entries(filter).every(([name, want]) => (Array.isArray(want?.$in) ? want.$in.includes(row[name]) : row[name] === want));

class Cursor {
    constructor(rows) {
        this.rows = rows;
    }
    project() {
        return this;
    }
    sort() {
        return this;
    }
    limit(count) {
        this.rows = this.rows.slice(0, count);
        return this;
    }
    toArray() {
        return answer(this.rows.splice(0));
    }
    next() {
        return answer(this.rows.shift() ?? null);
    }
    hasNext() {
        return answer(this.rows.length > 0);
    }
    out() {
        return this;
    }
    // As in the driver: the end of a cursor is a command too, and the pool can open a connection for it that stays.
    close() {
        setInterval(() => {}, 1000).unref();
        return answer();
    }
    async *[Symbol.asyncIterator]() {
        try {
            while (this.rows.length > 0) yield await this.next();
        } finally {
            await this.close();
        }
    }
}

class Bulk {
    execute() {
        return answer({});
    }
}
class Admin {
    listDatabases() {
        return answer({ databases: [] });
    }
}

class Collection {
    constructor(database, collection) {
        this.namespace = { database, collection };
        const key = database + "/" + collection;
        if (!ROWS.has(key)) ROWS.set(key, []);
        this.rows = ROWS.get(key);
    }
    find(filter = {}) {
        pool ??= setInterval(() => {}, 1000).unref();
        return new Cursor(this.rows.filter(matches(filter)));
    }
    findOne(filter = {}) {
        return answer(this.rows.find(matches(filter)) ?? null);
    }
    aggregate() {
        return new Cursor([...this.rows]);
    }
    initializeOrderedBulkOp() {
        return new Bulk();
    }
    countDocuments(filter = {}) {
        return answer(this.rows.filter(matches(filter)).length);
    }
    insertOne(row) {
        this.rows.push(row);
        return answer({ insertedId: row._id });
    }
    deleteOne(filter) {
        if (world.brokenDelete) return answer(new Error("delete refused"));
        const at = this.rows.findIndex(matches(filter));
        if (at >= 0) this.rows.splice(at, 1);
        return answer({});
    }
    deleteMany(filter) {
        if (world.brokenDelete) return answer(new Error("delete refused"));
        for (const row of this.rows.filter(matches(filter))) this.rows.splice(this.rows.indexOf(row), 1);
        return answer({});
    }
}

const no = () => false;
const guard = createNamespaceGuard({
    restricted: no,
    restrictedDatabase: no,
    replica: no,
    applying: no,
    settingUp: no,
    paused: no,
    pauseCommand: () => {},
    system: () => true,
    confinement: () => null,
    relation: () => undefined,
    namespaceOf: (value) => (value instanceof Collection ? value.namespace : null),
    isHandle: (value) => [Cursor, Collection, Bulk, Admin].some((type) => value instanceof type),
    refuse: () => {
        throw new Error("refused");
    },
    observe: { call: observedCall, through: observedThrough, release: observedRelease },
});

// A framework collection as the tests use one: Col() answers the guarded driver collection.
export function collection(database, name) {
    const operations = {};
    for (const operation of ["find", "findOne", "aggregate", "countDocuments", "initializeOrderedBulkOp", "insertOne", "deleteOne", "deleteMany"])
        operations[operation] = (...args) => guard.handle(guard.call({ database, collection: name, operation, args }, () => new Collection(database, name)[operation](...args)));
    return Object.assign(() => operations, { database: () => database, collection: () => name });
}
export const adminOf = (database) => guard.handle(guard.call({ database, operation: "admin", args: [] }, () => new Admin()));
export const ids = (value) => ({ bson: () => value, string: () => String(value) });
export const newId = () => randomUUID();
export const FINGERPRINT = "sha256:0000000000000000";

export const world = { bodies: {}, brokenDelete: false };

// Boots the worker of the application in `root`: the order of the starter, without ports, processes and the other loaders.
export async function boot(root) {
    writeFiles(root, FILES);
    globalThis.observedWorld = world;
    const silent = () => {};
    globalThis.đ = silent;
    globalThis.ß = { STARTER: "AppOne", THREAD: "worker", PROD: false, CWD: root, hooks: {}, log: silent, ntc: silent, err: silent, error: silent, on: silent };
    Object.assign(ß, {
        getLoggers: () => ({ err: silent, ntc: silent }),
        isAsyncFunction,
        isFunction,
        isNumber,
        isObject,
        isSyncFunction,
        is: (value) => value !== undefined,
        selftestRoute: () => false,
    });
    ß.context = await createContext();
    const { THREADS } = await discoverThreads({}, { cwd: root });
    await initThreads({ THREADS, THREAD: "worker", CWD: root });
    ß.ModuleManager = createModuleManager({ THREAD: "worker" });
    ß.selftest = createSelftest();
    const repositories = await ß.ModuleManager.loadRepositories([root]);
    for (const register of [registerFun, registerRun, registerHooks, registerSelftest]) register();
    await repositories.loadCollectionsBySuffix("modules");
    ß.selftest.observer.registerCollections({
        names: () => ["tester/fixtures", "tester/ledger"],
        template: (database, name) => (name.startsWith("ledger_") ? "ledger" : null),
        version: async (database, name) => (name === "ledger" ? { fingerprint: null, unavailable: "volatile" } : { fingerprint: FINGERPRINT }),
    });
}

let written = "";
// Every stream that this process wrote, for the scan of what must not be in one.
export const allStreams = () => written;

// One observed run of the given bodies. Returns the results, the stream and its records by test key.
export async function observe(bodies, { settleMs = 30, onRecord, ...options } = {}) {
    world.bodies = bodies;
    let text = "";
    const write = (line) => {
        text += JSON.stringify(line) + "\n";
        onRecord?.(line);
    };
    const results = await ß.selftest.run({ filter: Object.keys(bodies).map((key) => "=" + key), observe: { onRecord: write, settleMs }, ...options });
    written += text;
    const stream = readObservations(text);
    return { results, text, stream, of: Object.fromEntries(stream.records.map((record) => [record.key, record])) };
}

export const SECRET = "SENTINEL-jane@example.org"; // must be in no stream
export const Fixtures = collection("tester", "fixtures");
export async function trackedRow(tracker, tag) {
    const id = newId();
    await Fixtures().insertOne({ _id: id, tag, secret: SECRET });
    tracker.track(Fixtures, id);
    return id;
}

// A deterministic test: one tracked row, one call, one read, a verified removal.
export async function clean(self) {
    const tracker = ß.selftest.fixtures({ ids });
    await trackedRow(tracker, "a");
    await self.run.load();
    assert.equal((await Fixtures().find({ tag: "a" }).toArray()).length, 1);
    await tracker.conclude();
}
