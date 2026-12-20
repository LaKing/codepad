// @DOC Build Vue history routes from generated component metadata with a 404 fallback.
import { createRouter, createWebHistory } from "vue-router";
import { h } from "vue";
import * as components from "@/router-components.mjs";

// Fallback rendered for any URL no route component claims. Plain, self-contained markup (no
// Vuetify assumptions) so it works in every build; renders inside the app's <router-view>.
const NotFound = {
    render() {
        return h(
            "div",
            { style: "min-height:60vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:sans-serif;color:#8b95b8;gap:6px;padding:24px;" },
            [
                h("div", { style: "font-size:72px;font-weight:700;line-height:1;color:#4f7cff;" }, "404"),
                h("div", { style: "font-size:20px;color:#c9d2ee;" }, "This page does not exist."),
                h("div", { style: "font-size:14px;opacity:.8;" }, "Ez az oldal nem található."),
                h("div", { style: "font-size:13px;opacity:.6;margin-top:2px;" }, typeof window !== "undefined" ? window.location.pathname : ""),
                h("a", { href: "/", style: "margin-top:14px;color:#4f7cff;text-decoration:none;font-size:15px;" }, "← Back to start"),
            ],
        );
    },
};

function sortByMeta(a, b) {
    if (a.meta.sort > b.meta.sort) return 1;
    if (a.meta.sort < b.meta.sort) return -1;
    return 0;
}

function getComponentRoute(importName) {
    const component = components[importName];

    if (typeof component.path === "string" || typeof component.link === "string") {
        const route = { meta: {} };
        route.component = component;
        route.path = component.path || "/" + importName.toLowerCase();
        route.name = component.name;
        route.meta.name = component.name;
        route.meta.link = component.link || component.path || "/" + importName.toLowerCase();
        route.meta.icon = component.icon || "mdi-navigation-variant-outline";
        route.meta.sort = component.sort || 1000;
        route.meta.in = importName;
        route.meta.root = component.root || "root";
        if (typeof component.viewKey === "function") route.meta.viewKey = component.viewKey;
        //route.meta.section = component.section || null;

        if (component.query) {
            route.props = (route) => {
                const props = {};
                component.query.forEach((param) => {
                    props[param] = route.query[param];
                });
                return props;
            };
        }
        return route;
    }
    return null;
}

export default function ({ app }) {
    const allroutes = new Map();
    const parents = new Set();
    Object.keys(components).forEach((importName) => {
        const route = getComponentRoute(importName);
        if (!route) return;
        allroutes.set(importName, route);
        parents.add(route.meta.root);
    });

    function getChildren(from) {
        const children = new Map();

        allroutes.forEach((route, importName) => {
            if (route.meta.root !== from) return;
            // children are identified by importName
            const arr = getChildren(route.name);
            if (arr.length > 0) route.children = arr;
            children.set(importName, route);
        });

        return Array.from(children.values()).sort(sortByMeta);
    }

    const routes = getChildren("root");
    // Catch-all for any unmatched URL: render a real 404 page instead of a blank screen.
    routes.push({ path: "/:catchAll(.*)", component: NotFound });
    const router = createRouter({
        history: createWebHistory(),
        routes,
    });

    app.use(router);
}

/* @DOC
This module automatically generates Vue Router routes based on definitions within Vue components. 
The module traverses all registered components and creates routes based on the metadata provided by the components.

1. **Path Definition**: Each component must define a `path` or `link` in its `export default` script tag object. 
The `path` specifies the URL for the route, while `link` defines the default URI for buttons pointing to this component.
2. **Metadata**: The component may define additional metadata such as:
   - `name`: The route name, defaults to the component's importName if not provided.
   - `icon`: An optional Material Design icon, defaults to `"mdi-navigation-variant-outline"` if not provided.
   - `sort`: A numeric value to define the sorting order of the route in relation to others (defaults to 1000).
   - `root`: The root section the route belongs to, defaulting to `"root"`.
   - `section`: An optional categorization of the route under a specific section.
   - `viewKey`: A function `(route) => string`. While its answer stays the same, a route change keeps the mounted view (default: every navigation mounts it again, except a `router.replace` of the query).
   - `query`: An array of expected query parameters. The route's `props` will map these query parameters dynamically if provided.

- The generated routes support nested child routes, allowing a hierarchical structure based on the `root` and `section` metadata fields.
- You can control the order in which routes appear in navigational elements by adjusting the `sort` metadata within each component.

To use this feature, ensure each component correctly exports routing information in the component script tag.
Example component export:
```
<script>
export default {
  path: '/example',
  name: 'ExampleComponent',
  icon: 'mdi-example-icon',
  sort: 1,
  root: 'dashboard',
  section: 'user',
  query: ['id', 'type']
}
</script>
```
*/
