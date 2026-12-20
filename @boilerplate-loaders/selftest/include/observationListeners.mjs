// @DOC Which test registered a listener: pass-through EventEmitter and EventTarget methods that live only while a selftest observation is open
//
// A listener runs in the context of the code that emits, so a listener of test A on a shared emitter runs as test B when B
// emits, and no async resource shows it. Mechanism: a registration stores its test, and a dispatch that would run a listener of
// another test runs in a mixed frame, whose calls belong to nobody (observationAccount.mjs).
// Decision: the owners outlive the observation. A listener that a test left on a shared emitter runs in a later observed run
// too, and there it must not look like code of the test that emits.
// Decision: no listener is wrapped or replaced, so listeners(), off() and the order stay as they are without observation.
// The methods serve the whole thread, its IPC channel and sockets included: an error of this file never reaches their
// caller, and the original method runs exactly once.
import { EventEmitter, getEventListeners } from "node:events";

const rawListeners = EventEmitter.prototype.rawListeners;
const registered = new WeakMap(); // emitter or target → type → listener → Set of owners
const creators = new WeakMap(); // emitter → the tests of the frame that constructed it

// An owner is a test, or the body of a nested registry: { within: the tests around it }. The body is an owner of its own, so the
// test around it is another one when it emits. What the body leaves behind is still work of the tests around it.
export const testsOf = (owners) => [...new Set(owners.flatMap((owner) => owner.within ?? [owner]))];

// `account`: owners() → the owners of the current frame, mixed(owners, run) → a function that runs `run` in their mixed frame,
// fault() → the observation failed. Returns { left(test), restore() }.
export function installListeners(account) {
    const patches = [];
    let live = true;

    const attempt = (fn) => {
        if (!live) return undefined;
        try {
            return fn();
        } catch {
            account.fault();
            return undefined;
        }
    };
    const listenersOf = (target, type) => (target instanceof EventTarget ? getEventListeners(target, type) : Reflect.apply(rawListeners, target, [type]));

    const listed = (target, type, listener) => listenersOf(target, type).includes(listener);
    const disown = (target, type, listener) => registered.get(target)?.get(type)?.delete(listener);

    // `known`: the listener was there before this registration. Else its earlier owners removed it, and it is not theirs any more.
    function remember(target, type, listener, known) {
        if (!known) disown(target, type, listener);
        const current = account.owners();
        for (const owner of current) {
            if (!registered.has(target)) registered.set(target, new Map());
            const types = registered.get(target);
            if (!types.has(type)) types.set(type, new Map());
            const owners = types.get(type);
            if (!owners.has(listener)) owners.set(listener, new Set());
            owners.get(listener).add(owner);
        }
        for (const test of testsOf(current)) if (!test.sealed) test.registrations.push({ target: new WeakRef(target), type, listener });
    }

    // What runs `run` when the dispatch reaches a listener of another owner, else undefined. A listener that was removed is not
    // in the list any more; one that no test registered belongs to the code that emits.
    function dispatcher(target, type, run) {
        const owners = registered.get(target)?.get(type);
        if (owners === undefined) return undefined;
        const current = account.owners();
        const involved = new Set(current);
        for (const listener of listenersOf(target, type)) for (const owner of owners.get(listener) ?? []) involved.add(owner);
        return involved.size > current.length ? account.mixed([...involved], run) : undefined;
    }

    function patch(holder, name, replace) {
        const descriptor = Object.getOwnPropertyDescriptor(holder, name);
        const value = replace(descriptor.value);
        Object.defineProperty(value, "name", { value: descriptor.value.name });
        Object.defineProperty(holder, name, { ...descriptor, value });
        patches.push({ holder, name, value, descriptor });
    }
    const registers = (original) =>
        function (...args) {
            const known = attempt(() => listed(this, args[0], args[1]));
            const result = Reflect.apply(original, this, args);
            attempt(() => remember(this, args[0], args[1], known));
            return result;
        };
    const dispatches = (typeOf) => (original) =>
        function (...args) {
            const run = () => Reflect.apply(original, this, args);
            const mixed = attempt(() => dispatcher(this, typeOf(args[0]), run));
            return mixed === undefined ? run() : mixed();
        };

    function restore() {
        live = false;
        // A method that other code replaced meanwhile stays: ours is then inside it and does nothing (`live`).
        for (const { holder, name, value, descriptor } of patches) if (holder[name] === value) Object.defineProperty(holder, name, descriptor);
    }

    try {
        // once() and prependOnceListener() call on() and prependListener() with their own wrapper as the listener.
        for (const name of ["on", "addListener", "prependListener"]) patch(EventEmitter.prototype, name, registers);
        patch(
            EventEmitter.prototype,
            "emit",
            dispatches((type) => type),
        );
        patch(
            EventEmitter,
            "init",
            (original) =>
                function (...args) {
                    attempt(() => creators.set(this, testsOf(account.owners())));
                    return Reflect.apply(original, this, args);
                },
        );
        patch(EventTarget.prototype, "addEventListener", registers);
        patch(
            EventTarget.prototype,
            "dispatchEvent",
            dispatches((event) => event?.type),
        );
    } catch (error) {
        restore();
        throw error;
    }

    // How many listeners of `test` can still run although the test ended: they sit on an emitter that it did not create. Nothing
    // tells who created an EventTarget, so each listener left on one counts. A removed one is forgotten here: a long-lived
    // emitter would keep it in memory after the run.
    function left(test) {
        let held = 0;
        for (const { target, type, listener } of test.registrations) {
            const alive = target.deref();
            if (alive === undefined) continue;
            if (!listed(alive, type, listener)) disown(alive, type, listener);
            else if (!creators.get(alive)?.includes(test)) held++;
        }
        return held;
    }

    return { left, restore };
}
