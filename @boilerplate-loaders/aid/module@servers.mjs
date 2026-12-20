// @DOC Loads aid/ directories with AI tool definitions (servers threads only)
/* @DOC
## Aid Loader
Loads AI tool definitions from `aid/` directories in modules.
This loader runs on server threads (admin, login, etc.).

### Directory Variants
- `aid/` - Loaded on all server threads
- `aid@admin/` - Loaded only on admin thread
- `aid@servers/` - Loaded on all server threads

### File Convention
- `aid/toolName.mjs` → `this.aid.toolName()` on the owning module's context (there is no `ß.aid.<module>` global)
- Default export is the tool handler function
- Named exports provide metadata: description, inputSchema, parameters, instruction, scope/category

### Tool Pattern
Tools should export:
- `default` - Handler function receiving `$function` object (with `sid`, `parameters`, etc.)
- `description` - String describing what the tool does
- `inputSchema` - JSON Schema object for parameters (recommended)
- `parameters` - Alternative simple parameter definitions
- `properties` - Legacy property definitions (supports dynamic via `ß.jsonify()`)
- `instruction` - The tool's GENERIC instruction block, delivered to whichever model holds the grant
- `remoteInstruction` - The block an OAuth MCP session reads instead of `instruction` (same cap; @ai-modules/assistant include/instructionAssembly.mjs)
- `instructionOverrides` - Opt-in per-model/family/provider instruction text; static data, each entry needs a `reason`
- `scope` / `category` - Tool access categories (defaults to `["basic"]`)
- `permission` - Who may use the tool: `"authenticated"`, a permission key or keys (any of them); absent = administrators only (include/permission.mjs)
*/

import fs from "node:fs";
import path from "node:path";
import { createContract, normalizeSchema } from "./include/contract.mjs";
import { permissionGate } from "./include/permission.mjs";
// On this module's context for @system-modules/mcp-server, whose prompts and resources declare `permission` the same way.
export { permissionGate };

const aidFolder = path.resolve(ß.RUNTIME.documentation, "aid");

try {
    fs.mkdirSync(aidFolder, { recursive: true });
} catch (e) {
    Đ(e);
}

function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

function isAsyncFunction(i) {
    return Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

function normalizeScope({ scope, category } = {}) {
    const scopes = [];
    if (Array.isArray(scope)) scopes.push(...scope);
    else if (scope) scopes.push(scope);
    if (category) scopes.unshift(category);
    const normalized = [...new Set(scopes.filter(Boolean))];
    return normalized.length > 0 ? normalized : ["basic"];
}

async function processFiles({ files, loader }) {
    const { repository, collection, module } = this;
    const tools = {};

    for (const { file, name, suffix, dotted } of files) {
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(suffix)) continue;
        // The tool name is the file name: as in fun/run/store, a dotted base name would truncate to its first
        // segment and replace a sibling tool without a word.
        if (dotted) {
            this.ntc("aid loader: '" + file + "' has a dotted base name — skipped (names may not contain dots) in " + module + "/" + loader);
            continue;
        }

        // Import the tool definition
        const imported = await this.import("./" + loader + "/" + file);
        const {
            default: handler,
            description,
            inputSchema: _inputSchema,
            parameters: _parameters,
            properties,
            instruction,
            remoteInstruction,
            instructionOverrides,
            scope,
            category,
            permission,
            required,
            additionalProperties,
            strict,
            ...others
        } = imported;

        // Validate handler
        if (!isFunction(handler)) {
            this.err("Default export is not a function for ./" + loader + "/" + file);
            continue;
        }

        if (!description) this.ntc("No description, in ./" + loader + "/" + file);

        // Who may use the aid (include/permission.mjs). A malformed declaration falls back to administrators only.
        const gate = permissionGate(permission);
        if (gate.error) this.err("Invalid permission export in ./" + loader + "/" + file + " (" + gate.error + ") — administrators only");

        const contract = createContract(async (args) => await normalizeSchema(imported, value => ß.jsonify(value, args)));
        let schema;
        try {
            schema = await contract.getSchema();
        } catch {
            this.err("Invalid input schema for aid " + module + "." + name);
            continue;
        }

        // A link to every loaded aid file, for a person browsing runtime/documentation/aid. The module is in
        // the name: tool file names repeat across modules (list.mjs), and a link is replaced, never removed.
        // Relative, like runtime-paths.mjs: a release checkpoint refuses an absolute link as external.
        const destination = path.join(aidFolder, module + ":" + loader + ":" + file);
        try {
            fs.rmSync(destination, { force: true });
            fs.symlinkSync(path.relative(aidFolder, path.join(repository, collection, module, loader, file)), destination);
        } catch (e) {
            void e;
        }

        // Build overlay for function exports (wrap with module context)
        const overlay = {};
        const resource = { collection, module, loader, file }; // for an open selftest observation (ß.selftest.observer)
        for (const i in others) {
            if (!isFunction(others[i])) overlay[i] = others[i];
            else {
                if (isAsyncFunction(others[i]))
                    overlay[i] = async function aidfun(...args) {
                        ß.selftest?.observer?.active?.call("aid", resource);
                        const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                        return await others[i].call(context, ...args);
                    };
                else
                    overlay[i] = function aidfun(...args) {
                        ß.selftest?.observer?.active?.call("aid", resource);
                        const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                        return others[i].call(context, ...args);
                    };

                overlay[i].this = function getAidResource() {
                    return { repository, collection, module, loader, file };
                };
            }
        }

        // Create wrapped tool runner
        const aidRunner = async function aidRunner(...args) {
            ß.selftest?.observer?.active?.call("aid", resource);
            const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
            try {
                return await contract.invoke(handler, context, args);
            } catch (e) {
                đ(e);
            }
        };

        Object.defineProperty(aidRunner, "name", { value: handler.name });

        // Attach metadata
        const normalizedScope = normalizeScope({ scope, category });
        aidRunner.description = description || "";
        aidRunner.inputSchema = schema;
        aidRunner.instruction = instruction || "";
        // Destructured, like `instruction`, so a function export is resolved by the assembly (ß.jsonify) and never wrapped by the overlay.
        if (remoteInstruction !== undefined && remoteInstruction !== null) {
            if (typeof remoteInstruction === "string" || isFunction(remoteInstruction)) aidRunner.remoteInstruction = remoteInstruction;
            else this.err("remoteInstruction must be a string or a function, in ./" + loader + "/" + file);
        }
        // Model-specific instruction text is STATIC DATA, deliberately: the
        // audit surface (ß.run.assistant.listInstructionOverrides) must be able
        // to report every override and its reason with no model in hand, which
        // a computed entry could not support. Destructured out of `others` so
        // the function-overlay wrapper never touches it. A non-object export is
        // a defect in the aid — reject it here rather than let the resolver
        // silently see no overrides.
        if (instructionOverrides !== undefined && instructionOverrides !== null) {
            if (typeof instructionOverrides === "object" && !Array.isArray(instructionOverrides) && !isFunction(instructionOverrides)) aidRunner.instructionOverrides = instructionOverrides;
            else this.err("instructionOverrides must be a plain object keyed by model / family / provider, in ./" + loader + "/" + file);
        }
        aidRunner.scope = normalizedScope;
        aidRunner.category = category || normalizedScope[0];
        aidRunner.module = module;
        aidRunner.toolName = name;

        // Preserve legacy exports
        if (properties) aidRunner.properties = properties;
        if (required) aidRunner.required = required;
        if (additionalProperties !== undefined) aidRunner.additionalProperties = additionalProperties;
        if (strict !== undefined) aidRunner.strict = strict;

        // Apply function overlay
        Object.assign(aidRunner, overlay);
        aidRunner.getInputSchema = contract.getSchema;
        // After the overlay, so an aid's own exports cannot replace them. Plain enumerable properties: a wrapper
        // made with Object.assign(fn, runner) keeps them. `permits` refuses SYSTEM context (include/permission.mjs).
        aidRunner.permission = gate.permission;
        aidRunner.permits = gate.permits;

        aidRunner.this = function getAidResource() {
            return { repository, collection, module, loader, file };
        };

        if (name in tools) this.err("aid loader: name collision on '" + name + "' — '" + file + "' overwrites a prior file in " + module + "/" + loader);
        tools[name] = aidRunner;
    }

    return tools;
}

async function aidModuleDirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const module = this.module;

    const moduledir = path.join(this.repository, this.collection, this.module, loader);

    const tools = await processFiles.call(this, { files: ß.thread.loadTargetFiles(moduledir), loader });

    if (Object.keys(tools).length === 0) return;

    ß.ModuleManager.registerExports(module, "aid", tools);
}

export default function () {
    ß.thread.loadTargetDirectories("aid").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function aidModuledirLoader() {
                await aidModuleDirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );
}
