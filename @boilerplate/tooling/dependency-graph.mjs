// @DOC Framework tooling: visualizes the module dependency graph.
const β = Symbol.for("β");

function dependencyGraph() {
    const dependencies = {};

    const relations = ß.ModuleManager.listRelations();
    for (const f of relations) {
        const { Resource, Executor } = f();
        //Ł(Executor(), Resource());
        const executor = Executor(); // object with a module property
        const resource = Resource(); // array with objects that have a module property

        // Issue #012: skip one untagged edge, don't abort the whole graph. A bare
        // `return` here exited dependencyGraph() → undefined → visualize crash.
        if (!resource[β]) { console.error("No β symbol to get function resource", resource); continue; }

        if (!resource[β].hook) {
            if (!dependencies[executor.module]) dependencies[executor.module] = new Set();
            const { module } = resource[β]();
            if (module !== executor.module) dependencies[executor.module].add(module);
        }

        if (resource[β].hook) {
            // hooks have a kind of inverse role, and return an array of resources
            const resources = resource[β]();
            for (const resource of resources)
                if (resource.module !== executor.module) {
                    if (!dependencies[resource.module]) dependencies[resource.module] = new Set();
                    dependencies[resource.module].add(executor.module);
                }
        }
    }
    return dependencies;
}

function visualizeDependencyGraph(depGraph) {
    if (!depGraph) return; // issue #012 belt-and-braces: never Object.entries(undefined)
    // Convert Sets to Arrays for easier processing
    const graph = {};
    for (const [key, deps] of Object.entries(depGraph)) {
        graph[key] = Array.from(deps);
    }

    // Find root nodes (nodes that are not dependencies of others)
    const allDependencies = new Set();
    Object.values(graph).forEach((deps) => {
        deps.forEach((dep) => allDependencies.add(dep));
    });

    const rootNodes = Object.keys(graph).filter((node) => !allDependencies.has(node));

    console.log("🌳 DEPENDENCY GRAPH VISUALIZATION\n");
    console.log(`📊 Total modules: ${Object.keys(graph).length}`);
    console.log(`🌱 Root modules (no dependencies): ${rootNodes.length}`);
    console.log(`🔗 Dependency relationships: ${Object.values(graph).reduce((sum, deps) => sum + deps.length, 0)}\n`);

    // Function to print a node and its dependencies recursively
    function printNode(nodeName, visited = new Set(), prefix = "", isLast = true) {
        if (visited.has(nodeName)) {
            console.log(`${prefix}${isLast ? "└── " : "├── "}${nodeName} ⚠️  (circular reference)`);
            return;
        }

        visited.add(nodeName);

        const dependencies = graph[nodeName] || [];
        const hasNoDeps = dependencies.length === 0;
        const depCount = dependencies.length;

        // Print current node with dependency count
        const nodeSymbol = hasNoDeps ? "🍃" : "📦";
        const depInfo = depCount > 0 ? ` (${depCount} deps)` : " (leaf)";
        console.log(`${prefix}${isLast ? "└── " : "├── "}${nodeSymbol} ${nodeName}${depInfo}`);

        // Print dependencies
        dependencies.forEach((dep, index) => {
            const isLastDep = index === dependencies.length - 1;
            const newPrefix = prefix + (isLast ? "    " : "│   ");
            printNode(dep, new Set(visited), newPrefix, isLastDep);
        });

        visited.delete(nodeName);
    }

    // Print root nodes first
    if (rootNodes.length > 0) {
        console.log("🌱 ROOT MODULES (entry points):");
        console.log("═".repeat(50));
        rootNodes.forEach((root, index) => {
            const isLastRoot = index === rootNodes.length - 1;
            printNode(root, new Set(), "", isLastRoot);
            if (!isLastRoot) console.log("");
        });
    }

    // Find and display isolated nodes (no dependencies and not depended upon)
    const isolatedNodes = rootNodes.filter((node) => (graph[node] || []).length === 0);
    if (isolatedNodes.length > 0) {
        console.log("\n🏝️  ISOLATED MODULES (no dependencies, not used by others):");
        console.log("═".repeat(50));
        isolatedNodes.forEach((node) => {
            console.log(`🍃 ${node}`);
        });
    }

    // Display modules with most dependencies
    const modulesByDepCount = Object.entries(graph)
        .map(([name, deps]) => ({ name, count: deps.length }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);

    console.log("\n📈 MODULES WITH MOST DEPENDENCIES:");
    console.log("═".repeat(50));
    modulesByDepCount.forEach((item, index) => {
        const medal = index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : "🏅";
        console.log(`${medal} ${item.name}: ${item.count} dependencies`);
    });

    // Display most depended upon modules
    const dependencyCount = {};
    Object.values(graph).forEach((deps) => {
        deps.forEach((dep) => {
            dependencyCount[dep] = (dependencyCount[dep] || 0) + 1;
        });
    });

    const mostDependedUpon = Object.entries(dependencyCount)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5);

    console.log("\n⭐ MOST DEPENDED UPON MODULES:");
    console.log("═".repeat(50));
    mostDependedUpon.forEach(([name, count], index) => {
        const medal = index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : "⭐";
        console.log(`${medal} ${name}: used by ${count} modules`);
    });
}

const backendGraph = dependencyGraph();
visualizeDependencyGraph(backendGraph);

// Include frontend dependencies if available
if (ß.frontendDependencies) {
    console.log("\n\n🖥️  FRONTEND DEPENDENCY GRAPH\n");

    const frontendGraph = {};
    for (const [key, deps] of Object.entries(ß.frontendDependencies)) {
        frontendGraph[key] = Array.from(deps);
    }

    const totalFrontendRelations = Object.values(frontendGraph).reduce((sum, deps) => sum + deps.length, 0);
    console.log(`📊 Frontend modules with cross-module imports: ${Object.keys(frontendGraph).length}`);
    console.log(`🔗 Frontend dependency relationships: ${totalFrontendRelations}\n`);

    // Check for missing backend impose declarations
    const missingImpose = [];
    for (const [module, deps] of Object.entries(frontendGraph)) {
        const backendDeps = backendGraph[module] ? Array.from(backendGraph[module]) : [];
        for (const dep of deps) {
            if (!backendDeps.includes(dep)) {
                missingImpose.push({ module, dep });
            }
        }
    }

    if (missingImpose.length > 0) {
        console.log("⚠️  FRONTEND DEPENDENCIES MISSING FROM BACKEND impose():");
        console.log("═".repeat(50));
        for (const { module, dep } of missingImpose) {
            console.log(`  ${module} → ${dep}  (add: this.impose(ß.ModuleManager.getModuleContext("${dep}")))`);
        }
    } else {
        console.log("✅ All frontend dependencies are tracked in backend impose() calls.");
    }
}
