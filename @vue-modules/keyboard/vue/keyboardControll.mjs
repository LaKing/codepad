// @DOC Pinia store for keyboard shortcut control and input matching
import { defineStore } from "pinia";
import { reactive, getCurrentInstance, onUnmounted } from "vue";

/* global document */

const normalize = (txt = "") =>
    txt
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

export const useKeyboardControll = defineStore("keyboardControll", () => {
    const state = reactive({
        // if ctl is true, the keyboard controll dialog is shown
        ctl: false,
        // str is the input key sequence string
        str: "",
        // the matching item as text
        txt: null,
        // the matching item icon
        icon: null,
        // cycling info for multiple matches
        cycleInfo: null, // e.g. "2 of 4"
    });

    const inputHandlers = [];
    let lastCtrlPress = 0;
    let currentMatches = []; // Array of matching functions
    let currentMatchIndex = 0; // Index of currently selected match
    let keyQueue = [];

    function clear() {
        keyQueue = [];
        state.str = "";
        state.txt = null;
        state.icon = null;
        state.cycleInfo = null;
        currentMatches = [];
        currentMatchIndex = 0;
    }

    function setKeyState() {
        state.str = keyQueue.join("");

        // Get all matching functions
        const matches = inputHandlers.map((fn) => fn()).filter((match) => match !== null);

        if (matches.length === 0) {
            state.txt = null;
            state.icon = null;
            state.cycleInfo = null;
            currentMatches = [];
            currentMatchIndex = 0;
            return;
        }

        currentMatches = matches;

        // Ensure currentMatchIndex is within bounds
        if (currentMatchIndex >= currentMatches.length) {
            currentMatchIndex = 0;
        }

        const selectedMatch = currentMatches[currentMatchIndex];
        state.txt = selectedMatch.txt;
        state.icon = selectedMatch.icon;

        // Show cycle info if multiple matches
        if (currentMatches.length > 1) {
            state.cycleInfo = `${currentMatchIndex + 1} / ${currentMatches.length}`;
        } else {
            state.cycleInfo = null;
        }
    }

    function cycleToNext() {
        if (currentMatches.length <= 1) return;
        currentMatchIndex = (currentMatchIndex + 1) % currentMatches.length;
        setKeyState();
    }

    function cycleToPrevious() {
        if (currentMatches.length <= 1) return;
        currentMatchIndex = currentMatchIndex === 0 ? currentMatches.length - 1 : currentMatchIndex - 1;
        setKeyState();
    }

    function beginInput() {
        state.ctl = true;
        clear();
        // Remove focus from any currently focused element
        if (document.activeElement && document.activeElement.blur) {
            document.activeElement.blur();
        }
        inputHandlers.map((fn) => fn(true));
    }

    function abortInput() {
        if (!state.ctl) return;
        state.ctl = false;
        clear();
        inputHandlers.map((fn) => fn(null));
        keyQueue = [];
    }

    function handleGlobalKeypress(event) {
        const key = event.key;
        const code = event.code;

		if (event.repeat) return;
            
        if (key === "Control" || key === "Meta") {
            const now = Date.now();
            if (now - lastCtrlPress < 500) {
                event.preventDefault();
                beginInput();
            }
            lastCtrlPress = now;
            return;
        }

        if (!state.ctl) return;

        event.preventDefault();

        if (code === "Escape") return abortInput();

        // Handle Tab cycling
        if (code === "Tab") {
            if (currentMatches.length > 1) {
                event.stopPropagation();
                if (event.shiftKey) {
                    cycleToPrevious();
                } else {
                    cycleToNext();
                }
                return;
            }
        }

        if (code === "Enter" && currentMatches.length > 0) {
            event.stopPropagation();
            const selectedMatch = currentMatches[currentMatchIndex];
            const cx = selectedMatch({ event });
            if (cx === false) return clear();
            abortInput();
            return;
        }

        if (code === "Backspace" && keyQueue.length > 0) {
            keyQueue.pop();
            currentMatchIndex = 0; // Reset to first match when typing
            return setKeyState();
        }

        if (code === "Space") {
            keyQueue.push(" ");
            currentMatchIndex = 0; // Reset to first match when typing
        }

        if (/^[\p{L}\p{N}\p{P}\p{S}-]$/u.test(key)) {
            keyQueue.push(normalize(key));
            currentMatchIndex = 0; // Reset to first match when typing
        }

        setKeyState();
    }

    function onInput(txt = "", icon = "", updateHandler = () => {}, confirmHandler = () => {}) {
        const fn = (set) => {
            // the updateHandler may return a value, take that then, otherwise the default
            // for example, if a button is disabled it may return false
            if (typeof txt === "function") confirmHandler.txt = txt();
            else confirmHandler.txt = txt;

            if (typeof icon === "function") confirmHandler.icon = icon();
            else confirmHandler.icon = icon;

            const text = normalize(confirmHandler.txt);

            // set is for reset-like values
            if (set === true || set === false || set === null) {
                const u = updateHandler({ highlighted: set, focused: false });
                if (u === undefined) return null;
                return u;
            }

            // if this is a candidate by text match, it should return the confirmHandler
            const current = keyQueue.join("");
            if (text.includes(current)) {
                // ALL matches should be highlighteded
                const focused = currentMatches.length > 0 && currentMatches[currentMatchIndex] === confirmHandler;

                // Pass both highlighted states to the component
                const u = updateHandler({ highlighted: true, focused });
                if (u === true || u === undefined) return confirmHandler;
                return u;
            }

            // not a candidate by text match
            const u = updateHandler({ highlighted: false, focused: false });
            if (u === undefined) return null;
            return u;
        };

        inputHandlers.push(fn);

        // Auto-cleanup if called within a Vue component
        const instance = getCurrentInstance();
        if (instance) {
            onUnmounted(() => {
                const index = inputHandlers.indexOf(fn);
                if (index > -1) {
                    inputHandlers.splice(index, 1);
                }
            });
        }

        // return cleanup function for manual use
        return () => {
            const index = inputHandlers.indexOf(fn);
            if (index > -1) {
                inputHandlers.splice(index, 1);
            }
        };
    }

    return { state, onInput, handleGlobalKeypress };
});
