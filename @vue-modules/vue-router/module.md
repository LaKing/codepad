# vue-router - Auto-Generated Client-Side Routing

Automatically builds Vue Router routes from component metadata, supporting nested hierarchies and query-as-props.

## How It Works

1. At build time, `hooks@builder/vite.collect.mjs` scans for `.vue` files and collects them as router components
2. At runtime, `router.mjs` imports all collected components and reads their route metadata from the default export
3. Routes are organized into a tree based on `root` (parent name) and sorted by `sort` value
4. The router uses `createWebHistory()` for clean URLs

## Component Route Metadata

Define routing in the component's `<script>` default export:

```vue
<script>
export default {
    path: '/example',        // URL path (required, or use link)
    name: 'ExampleView',     // Route name, used as parent ref for children
    icon: 'mdi-example',     // Icon for navigation (default: mdi-navigation-variant-outline)
    sort: 100,               // Sort order in nav (default: 1000)
    root: 'root',            // Parent route name (default: "root")
    query: ['id', 'type'],   // Query params passed as props
    viewKey: (route) => '/example/' + route.params.id  // The view stays mounted while this answer stays the same (default: every navigation mounts it again, except a replace of the query)
}
</script>
```

## Route Structure

- Routes with `root: "root"` are top-level
- Routes with `root: "ParentName"` become children of the route named `ParentName`
- Children are sorted by `sort` value
- `link` and `path` are stored in `meta` for navigation components

A view with a `viewKey` gets no new mount for a route change that keeps the key, so it must watch the route parameters the key leaves out. The admin `Home.vue` reads it.

## Key Files

- `vue/main-compounds/router.mjs` - Route generation and router creation
- `hooks@builder/vite.collect.mjs` - Build-time component collection
