// @DOC The application's own version component — null when this tree is framework-only
/* @DOC
One owner per component, decided structurally rather than declared:

- root `version` IS `@boilerplate/version` (a symlink — the framework repo, and
  any framework-only deployment such as v4-demo) ⇒ there is no application
  component and this returns `null`;
- root `version` is a file of its own (an application repo with the framework
  vendored into `@boilerplate/`) ⇒ it holds ONLY the application's component.

Nothing has to be declared and nothing can drift: the version bump keeps writing
root `version`, which resolves to the framework file here and to the application
file there. `ß.BUILD_VERSION` is the composition of this and ß.FRAMEWORK_VERSION.
*/
import fs from "node:fs";

export default () => {
    try {
        if (fs.realpathSync("./version") === fs.realpathSync("./@boilerplate/version")) return null;
        const value = fs.readFileSync("./version", "utf-8").replace(/\r?\n?/g, "").trim();
        return value === "" ? null : value;
    } catch {
        return null;
    }
};
