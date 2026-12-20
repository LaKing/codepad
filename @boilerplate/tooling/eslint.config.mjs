// @DOC Framework ESLint flat config — framework globals, .mjs only, mirrors CLAUDE.md conventions
import { createRequire } from "node:module";
import { ALLOW as FUN_ALLOW, FUN_FILES, ioImportRegex } from "./check-fun-purity.mjs";
import { readSourceExclusions, sourceExclusionGlobs } from "./source-exclusions.mjs";

// eslint lives in @system-modules/eslint — module-owned node_modules, per the
// framework convention. There is no root package.json; the Vue build pipeline
// installs its frontend packages under var/vue/.
const require = createRequire(new URL("../../@system-modules/eslint/node_modules/", import.meta.url));
const js = require("@eslint/js");
const globals = require("globals");

const frameworkGlobals = {
    ß: "readonly",
    Ł: "readonly",
    đ: "readonly",
    Đ: "readonly",
};
for (let i = 0; i <= 9; i++) frameworkGlobals["Ł" + i] = "readonly";

// The project's own non-module trees (source-exclusions.mjs): read from the working directory, the
// project root lint.sh changes to, so an application checkout gets its own list through a linked
// @boilerplate. An unreadable list stops the lint instead of linting what it meant to exclude.
const sourceExclusions = readSourceExclusions(process.cwd());
if (sourceExclusions.errors.length > 0) throw new Error("eslint.config.mjs: " + sourceExclusions.errors.join("; "));

// fun/ does no I/O. The module list, the file globs and the per-file exemptions are
// check-fun-purity.mjs's, so lint.sh and the offline check refuse the same imports.
const funImports = (except) => ["error", { patterns: [{ regex: ioImportRegex(except), message: "fun/ does no I/O; use run/ or store/ (check-fun-purity.mjs)." }] }];

export default [
    {
        ignores: [
            "**/node_modules/**",
            "@boilerplate/documentation/**",
            "var/**",
            "runtime/**",
            "datastore/**",
            "index/**",
            "database/**",
            "uploads/**",
            "fox-builds/**",
            ".cache/**",
            ...sourceExclusionGlobs(sourceExclusions.entries),
            "migrate/**",
            "TODO/**",
        ],
    },
    {
        files: ["**/*.mjs"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: {
                ...globals.node,
                ...globals.browser,
                ...frameworkGlobals,
            },
        },
        rules: {
            ...js.configs.recommended.rules,
            // Strict equality everywhere, no exceptions — `==`/`!=` are
            // banned even against null (see CLAUDE.md Operators). Test for
            // null-or-undefined with `x === null || x === undefined`.
            eqeqeq: ["error", "always"],
            // functions: false — function declarations hoist, and mutually
            // recursive closures (e.g. core/thread-supervisor.mjs startThread/restart)
            // cannot be strictly ordered. variables: false — cross-scope
            // deferred references (callbacks using refs declared later) are
            // safe; same-scope use-before-declare (the runtime-TDZ-crash
            // class) is still an error.
            "no-use-before-define": ["error", { functions: false, classes: true, variables: false }],
            // CLAUDE.md mandates /* global name */ comments for referenced
            // globals; they must not collide with config-provided globals.
            "no-redeclare": ["error", { builtinGlobals: false }],
            "no-console": "warn",
            "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
            // catch { } is the sanctioned "ignorable error" idiom (CLAUDE.md
            // error-severity table)
            "no-empty": ["error", { allowEmptyCatch: true }],
            // ß.sid(sid) is null once the socket is gone (@fastify-modules/socketio/module.md), and a
            // channel handler that awaits can outlive its socket: `ß.sid(sid).openUrl(…)` then throws.
            // Only the direct `ß.sid(…).x` shape is caught; a facade held in a variable is the holder's care.
            "no-restricted-syntax": [
                "error",
                {
                    selector: "MemberExpression[optional=false] > CallExpression.object[callee.object.name='ß'][callee.property.name='sid']",
                    message: "ß.sid(sid) is null for a disconnected socket: write ß.sid(sid)?.x, or test the facade first.",
                },
            ],
        },
    },
    {
        // Standalone tooling and CLI clients — console IS the logger here
        files: ["@boilerplate/tooling/*.mjs", "@system-modules/cli/cli.mjs"],
        rules: { "no-console": "off" },
    },
    {
        // The kernel and the fault sinks write through the log line writer (@boilerplate/logging/include/
        // writeLine.mjs, print.mjs): console queues what a full log pipe did not take and process.exit()
        // discards the queue, so a FATAL line or a Đ box before an exit would be lost when the log is busy.
        files: ["@boilerplate/starter.mjs", "@boilerplate/thread.mjs", "@boilerplate/core/**/*.mjs", "@boilerplate/logging/**/*.mjs", "@boilerplate-general/debug-logging/**/*.mjs"],
        rules: { "no-console": "error" },
    },
    { files: FUN_FILES, rules: { "no-restricted-imports": funImports([]) } },
    // Only the I/O exemptions: an ALLOW entry with a memo alone exempts state writes, which ESLint does not check.
    ...[...FUN_ALLOW].filter(([, { modules }]) => Array.isArray(modules)).map(([file, { modules }]) => ({ files: [file], rules: { "no-restricted-imports": funImports(modules) } })),
    {
        // Fox-action source code runs in a VM context with injected DSL
        // globals (Nav, Alert, Database, State, Media, Files, …)
        files: ["**/onaction-sourcecode/**/*.mjs", "**/documents/*.actions/**/*.mjs", "**/documents/*_actions/**/*.mjs"],
        rules: { "no-undef": "off" },
    },
];
