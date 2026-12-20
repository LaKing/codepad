// @DOC Vue composable for context menu state and utilities
/* global window navigator document */
import { inject, toRaw } from "vue";

export function useContextMenu() {
    const state = inject("contextMenuState");
    const elementMenus = inject("contextMenuRegistry");
    const openContextMenu = inject("openContextMenu", null);
    
    // Helper function to get selected text
    function getSelectedText() {
        const selection = window.getSelection();
        return selection ? selection.toString().trim() : '';
    }
    
    // Helper function to copy text to clipboard
    async function copyToClipboard(text) {
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
                console.log('Text copied to clipboard');
            } else {
                // Fallback for older browsers or non-secure contexts
                const textArea = document.createElement('textarea');
                textArea.value = text;
                textArea.style.position = 'fixed';
                textArea.style.left = '-999999px';
                textArea.style.top = '-999999px';
                document.body.appendChild(textArea);
                textArea.focus();
                textArea.select();
                document.execCommand('copy');
                textArea.remove();
                console.log('Text copied to clipboard (fallback method)');
            }
        } catch (err) {
            console.error('Failed to copy text: ', err);
        }
    }
    
    // Create copy menu item for selected text
    function createCopyMenuItem(customText = null) {
        const selectedText = customText || getSelectedText();
        if (!selectedText) return null;
        
        return {
            label: `Copy "${selectedText.length > 30 ? selectedText.substring(0, 30) + '...' : selectedText}"`,
            onClick: () => copyToClipboard(selectedText)
        };
    }
    
    // Add copy functionality to existing menu items
    function addCopyToItems(items, includeSelected = true) {
        const newItems = [...items];
        
        if (includeSelected) {
            const copyItem = createCopyMenuItem();
            if (copyItem) {
                newItems.unshift(copyItem); // Add at the beginning
            }
        }
        
        return newItems;
    }
    
    // Register a context menu for a specific element
    function registerContextMenu(element, items) {
        if (element && items) {
            elementMenus.set(element, items);
        }
    }
    
    // Unregister a context menu for a specific element
    function unregisterContextMenu(element) {
        if (element && elementMenus.has(element)) {
            elementMenus.delete(element);
        }
    }
    
    // Get context menu for an element
    function getContextMenu(element) {
        let currentElement = element;
        while (currentElement && currentElement !== document) {
            if (elementMenus.has(currentElement)) {
                return elementMenus.get(currentElement);
            }
            currentElement = currentElement.parentElement;
        }
        return null;
    }
    
    // Show context menu at the click point; through the plugin it gets the same viewport
    // clamping and focus restore as a right-click opened by the global handler.
    function showContextMenu(x, y, items) {
        if (openContextMenu) return openContextMenu(x, y, items);
        state.x = x;
        state.y = y;
        state.items = items;
        state.show = true;
    }

    // Hide context menu. With `items`, hide only while that very list is the one showing: the
    // menu state is shared by the whole app, so a caller that closes "its" menu periodically
    // (the timeline on every render) must not close a menu someone else opened meanwhile.
    // Pitfall: any argument is taken as that token, so never bind this directly as an event
    // handler (the event object would be the token and nothing would close).
    function hideContextMenu(items) {
        if (items !== undefined && toRaw(state.items) !== items) return;
        state.show = false;
    }
    
    return {
        state,
        registerContextMenu,
        unregisterContextMenu,
        getContextMenu,
        showContextMenu,
        hideContextMenu,
        getSelectedText,
        copyToClipboard,
        createCopyMenuItem,
        addCopyToItems
    };
}