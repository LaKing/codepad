// @DOC Ordering-edge graph helpers of the rollout plan: the strongly connected thread groups that no restart order can satisfy.
//
// contract-plan.mjs rollout() turns each group into a coordinated activation; the edges come from rpc/ipc/channel
// evidence and from the database-format plan (format-plan.mjs).
// Strongly connected groups of size > 1 in the ordering edges (Tarjan): threads that must each start after the other.
export function cycles(edges) {
    const index = new Map();
    const low = new Map();
    const stack = [];
    const groups = [];
    let next = 0;
    const visit = (v) => {
        index.set(v, next);
        low.set(v, next++);
        stack.push(v);
        for (const w of edges.get(v) ?? []) {
            if (!index.has(w)) visit(w), low.set(v, Math.min(low.get(v), low.get(w)));
            else if (stack.includes(w)) low.set(v, Math.min(low.get(v), index.get(w)));
        }
        if (low.get(v) !== index.get(v)) return;
        const group = [];
        let w;
        do group.push((w = stack.pop()));
        while (w !== v);
        if (group.length > 1) groups.push(group.sort());
    };
    for (const v of edges.keys()) if (!index.has(v)) visit(v);
    return groups;
}
