// @DOC CodeMirror extension setup for the editor - provides basic setup, language modes, and theme configuration
// Supports JS/MJS/HTML/Vue/Shell; themes: daylight, light, cobalt, dark (stored in localStorage)
/* global localStorage */

import {
    keymap,
    highlightSpecialChars,
    drawSelection,
    highlightActiveLine,
    dropCursor,
    rectangularSelection,
    crosshairCursor,
    lineNumbers,
    highlightActiveLineGutter,
    EditorView,
} from "@codemirror/view";

import { EditorState } from "@codemirror/state";
import { defaultHighlightStyle, syntaxHighlighting, indentOnInput, bracketMatching, StreamLanguage, foldKeymap, indentUnit } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap, insertTab, indentLess } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, completionKeymap, closeBracketsKeymap } from "@codemirror/autocomplete";
import { lintKeymap, lintGutter } from "@codemirror/lint";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { vue as vueLang } from "@codemirror/lang-vue";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { dart } from "@codemirror/legacy-modes/mode/clike";
import * as thememirror from "thememirror";

// Basic editor setup
export function getBasicSetup() {
    return [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        bracketMatching(),
        autocompletion(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        indentUnit.of("  "),
        keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...completionKeymap,
            ...lintKeymap,
            {
                key: "Tab",
                preventDefault: true,
                run: insertTab,
            },
            {
                key: "Shift-Tab",
                preventDefault: true,
                run: indentLess,
            },
        ]),
    ];
}

// Language-specific extensions
export function getLanguageExtensions(ext) {
    const extensions = [];
    switch (ext) {
        case "js":
        case "mjs":
            extensions.push(javascript());
            extensions.push(lintGutter());
            break;
        case "html":
            extensions.push(html());
            extensions.push(lintGutter());
            break;
        case "vue":
            extensions.push(vueLang());
            extensions.push(lintGutter());
            break;
        case "sh":
            extensions.push(StreamLanguage.define(shell));
            extensions.push(lintGutter());
            break;
        case "dart":
            extensions.push(StreamLanguage.define(dart));
            break;
        default:
            break;
    }
    return extensions;
}

// Theme and styling extensions
export function getThemeExtensions(...a) {
    const codepadThemeMap = {
        daylight: {
            theme: thememirror.clouds,
            selectionMatch: "#F883",
            activeLine: "#8882",
            selectionBackground: "#68A4",
        },
        light: {
            theme: thememirror.espresso,
            selectionMatch: "#92A4",
            activeLine: "#12A1",
            selectionBackground: "#12A3",
        },
        cobalt: {
            theme: thememirror.cobalt,
            selectionMatch: "#CCF6",
            activeLine: "#0003",
            selectionBackground: "#CCF5",
        },
        dark: {
            theme: thememirror.dracula,
            selectionMatch: "#F209",
            activeLine: "#8882",
            selectionBackground: "#F006",
        },
    };

    const localTheme = Object.keys(codepadThemeMap).includes(localStorage.getItem("theme")) ? localStorage.getItem("theme") : "cobalt";
    const codepadTheme = codepadThemeMap[localTheme];

    const highlightTheme = EditorView.theme(
        {
            // the other instances like the selection
            ".cm-selectionMatch": {
                backgroundColor: codepadTheme.selectionMatch,
            },
        },
        //{ dark: true },
    );

    const activeLineHighlightStyle = EditorView.baseTheme({
        // the current active line where the cursor is
        ".cm-line.cm-activeLine": {
            backgroundColor: codepadTheme.activeLine,
        },
    });

    const customSelectionStyle = EditorView.baseTheme({
        // selected text
        "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
            backgroundColor: codepadTheme.selectionBackground,
        },
        ".cm-selectionBackground": {
            backgroundColor: codepadTheme.selectionBackground,
        },
    });

    return [codepadTheme.theme, highlightTheme, activeLineHighlightStyle, customSelectionStyle];
}
/*

| Priority | Action |
|----------|--------|
| **P0** | Patch `Pad.setContent` to advance `pos` for inserts (and move `pos` *after* applying deletes). |
| **P0** | Call `this.pull()` in the deletion handler so external changes resync. |
| **P1** | Add a per-pad write-lock or debounce in `pushUpdatePad`. |
| **P1** | Apply the same `\r\n → \n` normalisation when *writing* (or drop it on read and let the editor preserve line endings). |
| **P2** | Remove the stray leading dots in `codemirrorExtensions.mjs` and run ESLint / unit tests to catch similar typos early. |


*/
