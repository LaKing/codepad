// @DOC Verifies that installed button components register live keyboard labels and icons, including the label fallback.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
/* global ß */

const components = ["main-button", "icon-button", "menu-button", "menu-button-item", "tick-button", "tick-icon-button"];

export default async function keyboardRegistration() {
    const require = createRequire(path.join(ß.RUNTIME.root, "vue", "package.json"));
    const { parse, compileScript } = require("@vue/compiler-sfc");

    for (const name of components) {
        const file = path.join(ß.CWD, "@vue-modules", "vuetify-button-components", "vue", "main-compounds", "components", name + ".vue");
        const { descriptor, errors } = parse(await readFile(file, "utf8"), { filename: file });
        assert.deepEqual(errors, [], name + " must parse");

        const { scriptSetupAst } = compileScript(descriptor, { id: name });
        const registration = scriptSetupAst.find((node) => node.type === "ExpressionStatement" && node.expression.callee?.name === "onInput");
        assert.ok(registration, name + " must register with the keyboard store");
        const getters = registration.expression.arguments.slice(0, 2);
        assert.equal(getters.length, 2, name + " must provide a label and an icon");
        for (const getter of getters) assert.equal(getter.type, "ArrowFunctionExpression", name + " must pass live getters to onInput");

        const props = { text: "", tooltip: "Choose assistant", icon: "mdi-menu", item: { title: "", tooltip: "Choose assistant", icon: "mdi-menu" } };
        const source = descriptor.scriptSetup.content;
        const [label, icon] = runInNewContext("[" + getters.map((getter) => source.slice(getter.start, getter.end)).join(", ") + "]", { props });
        assert.equal(label(), "Choose assistant", name + " initially uses the fallback");
        assert.equal(icon(), "mdi-menu");

        Object.assign(props, { text: "Current assistant", icon: "mdi-robot" });
        props.item = { title: "Current assistant", icon: "mdi-robot" };
        assert.equal(label(), "Current assistant", name + " uses the new label without registering again");
        assert.equal(icon(), "mdi-robot", name + " uses the new icon without registering again");

        Object.assign(props, { text: "", tooltip: "New fallback" });
        props.item = { tooltip: "New fallback" };
        assert.equal(label(), "New fallback", name + " uses the latest fallback when the label is cleared");
    }
}
