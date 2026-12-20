// @DOC ESLint configuration generator for in-editor linting - defines rules and globals per file extension
// Includes boilerplate globals (ß, Ł, đ, Đ), browser APIs, and Vue macros; max-lines: 250

//import eslintPluginVue from 'eslint-plugin-vue';
//import vueEslintParser from 'vue-eslint-parser';

const browserKeywords = [
    // ES / JS language globals
    "globalThis", // the universal global object
    "Promise",
    "Map",
    "Set",
    "WeakMap",
    "WeakSet",
    "Symbol",
    "BigInt",
    "Intl",
    "Reflect",
    "Proxy",
    "TextEncoder",
    "TextDecoder",
    "URLSearchParams",
    "AbortController", // for fetch/XHR aborting

    // DOM / Browser-specific
    "EventSource",
    "BroadcastChannel",
    "File",
    "FileList",
    "Headers",
    "Request",
    "Response",
    "AudioContext",
    "OfflineAudioContext",
    "OffscreenCanvas",
    "VisualViewport",
    "SubtleCrypto",
    "PerformanceObserver",
    "PerformanceEntry",
    "ResizeObserver",
    "IntersectionObserver",

    // Node.js-specific
    "Buffer",
    "process",
    "require",
    "module",
    "exports",
    "setImmediate",
    "clearImmediate",
    "queueMicrotask",
    "global",
];

const vueMacros = "defineProps defineEmits defineExpose withDefaults".split(" ");

export default function (ext) {
    const o = {
        languageOptions: {
            parserOptions: {
                ecmaVersion: "latest",
                sourceType: "module",
            },
            globals: {
                CodeMirror: true,
                ß: "writable",
                Ł: "readonly",
                đ: "readonly",
                Đ: "readonly",
                ł: "readonly",
                Map: "readonly",
                Set: "readonly",
                WeakMap: "readonly",
                WeakSet: "readonly",
                Promise: "readonly",
                fetch: "readonly",
                console: "readonly",
                process: "readonly",
                structuredClone: "readonly",
                setTimeout: "readonly",
                setInterval: "readonly",
            },
        },
        rules: {
            "max-lines": ["error", { max: 250, skipComments: true }],
            "array-callback-return": ["error"],
            "constructor-super": ["error"],
            "for-direction": ["error"],
            "getter-return": ["error"],
            "no-async-promise-executor": ["error"],
            "no-class-assign": ["error"],
            "no-compare-neg-zero": ["error"],
            "no-cond-assign": ["error"],
            "no-const-assign": ["error"],
            "no-constant-binary-expression": ["error"],
            "no-constructor-return": ["error"],
            "no-control-regex": ["error"],
            "no-debugger": ["error"],
            "no-dupe-args": ["error"],
            "no-dupe-class-members": ["error"],
            "no-dupe-else-if": ["error"],
            "no-dupe-keys": ["error"],
            "no-duplicate-case": ["error"],
            "no-duplicate-imports": ["error"],
            "no-empty-character-class": ["error"],
            "no-empty-pattern": ["error"],
            "no-ex-assign": ["error"],
            "no-fallthrough": ["error"],
            "no-func-assign": ["error"],
            "no-import-assign": ["error"],
            "no-inner-declarations": ["error"],
            "no-invalid-regexp": ["error"],
            "no-irregular-whitespace": ["error"],
            "no-loss-of-precision": ["error"],
            "no-misleading-character-class": ["error"],
            "no-new-native-nonconstructor": ["error"],
            "no-new-symbol": ["error"],
            "no-obj-calls": ["error"],
            "no-promise-executor-return": ["error"],
            "no-prototype-builtins": ["error"],
            "no-self-assign": ["error"],
            "no-self-compare": ["error"],
            "no-setter-return": ["error"],
            "no-sparse-arrays": ["error"],
            "no-template-curly-in-string": ["error"],
            "no-this-before-super": ["error"],
            "no-undef": ["error"],
            "no-unexpected-multiline": ["error"],
            "no-unmodified-loop-condition": ["error"],
            "no-unreachable": ["error"],
            "no-unreachable-loop": ["error"],
            "no-unsafe-finally": ["error"],
            "no-unsafe-negation": ["error"],
            "no-unsafe-optional-chaining": ["error"],
            "no-unused-private-class-members": ["error"],
            "no-unused-vars": ["error", { args: "none" }],
            "no-use-before-define": [
                "error",
                {
                    functions: true,
                    classes: true,
                    variables: true,
                    allowNamedExports: false,
                },
            ],
            "no-useless-backreference": ["error"],
            "require-atomic-updates": ["error"],
            "use-isnan": ["error"],
            "valid-typeof": ["error"],
            "no-case-declarations": ["error"],
            "no-delete-var": ["error"],
            "no-empty": ["error"],
            "no-extra-boolean-cast": ["error"],
            "no-extra-semi": ["error"],
            "no-global-assign": ["error"],
            "no-nonoctal-decimal-escape": ["error"],
            "no-octal": ["error"],
            "no-redeclare": ["error"],
            "no-regex-spaces": ["error"],
            "no-shadow-restricted-names": ["error"],
            "no-unused-labels": ["error"],
            "no-useless-catch": ["error"],
            "no-useless-escape": ["error"],
            "no-with": ["error"],
            "require-yield": ["error"],
            eqeqeq: ["error"],
        },
    };

    if (ext === "vue") {
        for (const keyword of browserKeywords) o.languageOptions.globals[keyword] = "readonly";
        for (const keyword of vueMacros) o.languageOptions.globals[keyword] = "readonly";
        o.rules["no-unused-vars"] = ["off"];
    }

    return o;
}
