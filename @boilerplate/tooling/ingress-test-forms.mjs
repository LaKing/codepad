// @DOC Which of the two ingress.ontest forms each ingress call of a selftest must have: declared for a dependency of the tested module, extra for a module that only the test needs.
//
// A test says "declared" when the tested module reaches the target during boot on every thread where the test loads, and
// "extra" otherwise. So a dependency that leaves the module fails its test by name, and the test graph holds the surplus
// only. A test that loads on no thread of this tree (an application without that thread) may use either form for a
// dependency of the module.
// Used by check-ingress-at-boot.mjs. A browser scenario is exempt: the operator CLI evaluates it, in a context of its own.
import { filesOfThread } from "./thread-files.mjs";

export const isSelftest = (own) => /^selftest(@[^/]+)?\//.test(own);

// files: Map<real path, { module, own, at, sites, ... }>, tests included. declaredOn: Map<view, Set<"module -> target">>.
// whole: the pairs that the modules use anywhere. → [{ at, line, module, target, found, required }], the calls to change.
export function wrongForms(files, declaredOn, whole) {
    const wrong = [];
    const loadedOn = new Map([...declaredOn.keys()].map((view) => [view, filesOfThread(files, view)]));
    for (const [real, { module, own, at, sites }] of files) {
        const views = isSelftest(own) ? [...declaredOn].filter(([view]) => loadedOn.get(view).has(real)) : [];
        for (const { target, line, form } of sites) {
            const found = form;
            const add = (required) => wrong.push({ at, line, module, target, found, required });
            if (!isSelftest(own)) {
                if (found !== "ingress") add("ingress");
                continue;
            }
            const pair = module + " -> " + target;
            const depends = target === module || (views.length > 0 ? views.every(([, declared]) => declared.has(pair)) : whole.has(pair));
            const either = views.length === 0 && depends && target !== module;
            const required = depends ? "declared" : "extra";
            if (found !== required && !(either && found === "extra")) add(required);
        }
    }
    return wrong;
}

export function describe({ at, line, module, target, found, required }) {
    const call = (form) => (form === "ingress" ? "this.ingress" : "this.ingress.ontest." + form);
    const why = {
        ingress: "module code has no ontest form",
        declared: target === module ? "it is the tested module itself" : module + " reaches it during boot on every thread of the test",
        extra: module + " does not reach it during boot on every thread of the test",
    };
    return at + ":" + line + " " + module + " -> " + target + ": use " + call(required) + ", not " + call(found) + " (" + why[required] + ")";
}
