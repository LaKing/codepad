// @DOC Vue directive v-cmd for element-specific context menus
export default {
    install(app) {
        let elementMenus;
        
        if (app.config.globalProperties.$contextMenuRegistry) {
            elementMenus = app.config.globalProperties.$contextMenuRegistry;
        } else if (app._context?.provides?.contextMenuRegistry) {
            elementMenus = app._context.provides.contextMenuRegistry;
        }
        
        if (!elementMenus) {
            console.warn('ContextMenuDirective: contextMenuRegistry not found. Make sure ContextMenuPlugin is installed first.');
            return;
        }

        // Store the original binding value without executing it
        function createLazyMenuFunction(bindingValue) {
            return () => {
                // Only execute when actually needed (on right-click)
                if (typeof bindingValue === 'function') {
                    // This could be async - let the plugin handle the await
                    return bindingValue();
                }
                
                // Handle arrays, computed, reactive values
                if (Array.isArray(bindingValue)) {
                    return bindingValue;
                }
                
                // Handle computed/reactive values
                const menuItems = bindingValue.value || bindingValue;
                return Array.isArray(menuItems) ? menuItems : [];
            };
        }

        app.directive('cmd', {
            mounted(el, binding) {
                if (!binding.value) {
                    console.warn('v-cmd requires a value');
                    return;
                }

                // Store the lazy function - doesn't execute the async function yet
                elementMenus.set(el, createLazyMenuFunction(binding.value));
                el._contextMenuBinding = binding.value;
            },
            
            updated(el, binding) {
                if (!binding.value) {
                    console.warn('v-cmd requires a value');
                    return;
                }

                // Only update if the binding actually changed
                if (el._contextMenuBinding !== binding.value) {
                    elementMenus.set(el, createLazyMenuFunction(binding.value));
                    el._contextMenuBinding = binding.value;
                }
            },
            
            unmounted(el) {
                if (elementMenus.has(el)) {
                    elementMenus.delete(el);
                }
                delete el._contextMenuBinding;
            }
        });
    }
};