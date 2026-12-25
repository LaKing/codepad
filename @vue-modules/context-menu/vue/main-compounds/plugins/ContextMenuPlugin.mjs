// @DOC Vue plugin providing context menu state and handlers
/* global document window navigator */
import { reactive } from "vue";
import ContextMenuComponent from "../components/ContextMenuComponent.vue";
import { openMenuAt } from "./menuPosition.mjs";
import { standsAside } from "./ownContextMenu.mjs";
import { createMenuFocus } from "./menuFocus.mjs";

// App (re)mount reinstalls this plugin (reconnect creates a fresh app). The document listeners
// below close over that app's reactive state/WeakMap, so without removing the previous pair each
// reconnect stacks another contextmenu/click handler competing for the same event and pins the old
// state graph. Keep module-level references and remove the previous pair before installing the new
// ones — exactly one of each stays live and the old app's state becomes collectible. Issue 0710#003.
let ctxMenuHandler;
let ctxClickHandler;

export default {
    install(app) {
        const state = reactive({
            show: false,
            // Mounted ContextMenuComponent instances; the component counts itself.
            hosts: 0,
            x: 0,
            y: 0,
            // _anchorX/Y preserve the original click coordinates so the
            // refine pass clamps from the same origin every time, rather
            // than drifting further with each measurement.
            _anchorX: 0,
            _anchorY: 0,
            items: [],
            loading: false
        });

        const elementMenus = new WeakMap();

        const menuFocus = createMenuFocus({ page: document, insideMenu: isInsideContextMenu });

        app.provide("contextMenuState", state);
        app.provide("contextMenuRegistry", elementMenus);
        app.provide("contextMenuFocus", menuFocus);
        // Programmatic opening (useContextMenu().showContextMenu): the same viewport clamping and
        // focus restore as a right-click opened by the handler below.
        app.provide("openContextMenu", (x, y, items) => {
            menuFocus.opened(menuFocus.holder());
            openMenuAt(state, x, y, items);
        });
        app.config.globalProperties.$contextMenuRegistry = elementMenus;
        app.component("ContextMenuComponent", ContextMenuComponent);

        // Find the menu function for an element (doesn't execute it)
        function getMenuFunctionForElement(element) {
            let currentElement = element;
            while (currentElement && currentElement !== document) {
                if (elementMenus.has(currentElement)) {
                    return elementMenus.get(currentElement);
                }
                currentElement = currentElement.parentElement;
            }
            return null;
        }

        function isInsideContextMenu(node) {
            const el = node && node.nodeType === 3 ? node.parentElement : node;
            return Boolean(el && typeof el.closest === "function" && el.closest(".context-menu-list"));
        }

        function getSelectedText() {
            if (isInsideContextMenu(document.activeElement)) return "";
            const selection = window.getSelection();
            if (!selection || isInsideContextMenu(selection.anchorNode)) return "";
            return selection.toString().trim();
        }

        async function copyToClipboard(text) {
            try {
                if (navigator.clipboard && window.isSecureContext) {
                    await navigator.clipboard.writeText(text);
                    console.log("Text copied to clipboard");
                } else {
                    const textArea = document.createElement("textarea");
                    textArea.value = text;
                    textArea.style.position = "fixed";
                    textArea.style.left = "-999999px";
                    textArea.style.top = "-999999px";
                    document.body.appendChild(textArea);
                    textArea.focus();
                    textArea.select();
                    document.execCommand("copy");
                    textArea.remove();
                    console.log("Text copied to clipboard (fallback method)");
                }
            } catch (err) {
                console.error("Failed to copy text: ", err);
            }
        }

        // Find the closest editable element (contenteditable, textarea, or input)
        function findEditableElement(element) {
            let current = element;
            while (current && current !== document) {
                if (current.isContentEditable || current.tagName === "TEXTAREA" || (current.tagName === "INPUT" && current.type === "text")) {
                    return current;
                }
                current = current.parentElement;
            }
            return null;
        }

        async function pasteFromClipboard(targetElement) {
            try {
                const text = await navigator.clipboard.readText();
                if (!text) return;
                const editable = findEditableElement(targetElement);
                if (editable) {
                    editable.focus();
                    document.execCommand("insertText", false, text);
                }
            } catch (err) {
                console.error("Failed to paste: ", err);
            }
        }

        // Remove the previous app's listeners before installing this app's pair (0710#003).
        if (ctxMenuHandler) document.removeEventListener("contextmenu", ctxMenuHandler);
        if (ctxClickHandler) document.removeEventListener("click", ctxClickHandler);

        // Right-click handler - only executes async functions when triggered
        ctxMenuHandler = async (e) => {
            // A component that owns its right-click menu ([data-own-contextmenu]) or a code
            // editor: stand aside before anything else (see ownContextMenu.mjs).
            if (standsAside(e)) return;
            // The plugin is installed in every build, but a root component can omit the menu's renderer.
            // Without a renderer the browser's native menu must stay, or right-click does nothing.
            if (state.hosts === 0) return;
            e.preventDefault();
            const focusHolder = menuFocus.holder();
            state._anchorX = e.clientX;
            state._anchorY = e.clientY;
            state.x = e.clientX;
            state.y = e.clientY;

            // Get the menu function (but don't execute it yet)
            const menuFunction = getMenuFunctionForElement(e.target);
            const rightClickTarget = e.target;

            const items = [];
            const selectedText = getSelectedText();
            const isEditable = !!findEditableElement(rightClickTarget);

            // Add copy option if text is selected
            if (selectedText) {
                const label = selectedText.length > 30 ? selectedText.substring(0, 30) + "..." : selectedText;
                items.push({
                    icon: "mdi-content-copy",
                    label: `¤¤&en Copy: ¤¤&hu Másolás: ¤¤ "${label}"`,
                    onClick: () => copyToClipboard(selectedText),
                });

                // Add cut option if text is selected and element is editable
                if (isEditable) {
                    items.push({
                        icon: "mdi-content-cut",
                        label: `¤¤&en Cut: ¤¤&hu Kivágás: ¤¤ "${label}"`,
                        onClick: async () => {
                            await copyToClipboard(selectedText);
                            const editable = findEditableElement(rightClickTarget);
                            if (editable) {
                                editable.focus();
                                document.execCommand("delete");
                            }
                        },
                    });
                }
            }

            // Add paste option if the target is an editable element and no custom menu is registered
            // Custom v-cmd menus (e.g. vuetiform fields) provide their own paste handling
            if (isEditable && !menuFunction) {
                items.push({
                    icon: "mdi-content-paste",
                    label: "¤¤&en Paste ¤¤&hu Beillesztés ¤¤",
                    onClick: () => pasteFromClipboard(rightClickTarget),
                });
            }

            // If there's a custom menu function, execute it now
            if (menuFunction) {
                try {
                    // Show loading state if we expect this might be async
                    const isAsync = menuFunction.constructor.name === 'AsyncFunction' || 
                                  menuFunction.toString().includes('await') ||
                                  menuFunction.toString().includes('Promise');
                    
                    if (isAsync) {
                        menuFocus.opened(focusHolder);
                        state.loading = true;
                        state.items = [...items, { label: 'Loading...', onClick: () => {} }];
                        state.show = true;
                    }

                    // Execute the function (could be async)
                    const customItems = await menuFunction();
                    
                    if (Array.isArray(customItems)) {
                        items.push(...customItems);
                    }
                } catch (error) {
                    console.error('Error loading context menu:', error);
                    items.push({ label: 'Error loading menu', onClick: () => {} });
                } finally {
                    state.loading = false;
                }
            } else {
                // Default menu
                items.push({ label: "Refresh", onClick: () => window.location.reload() });
            }

            menuFocus.opened(focusHolder);
            openMenuAt(state, state._anchorX, state._anchorY, items);
        };

        ctxClickHandler = () => (state.show = false);

        document.addEventListener("contextmenu", ctxMenuHandler);
        document.addEventListener("click", ctxClickHandler);
    },
};