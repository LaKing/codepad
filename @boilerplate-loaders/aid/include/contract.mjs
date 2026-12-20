// @DOC Canonical JSON Schema contracts shared by every aid transport; reject before factory invocation.
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

function invalid(error) {
    const result = { success: false, error, code: error };
    // Confirmation consumers can choose execute; invalid arguments reach neither handler phase.
    return { output: async () => result, execute: async () => result };
}

export function createContract(resolveSchema) {
    // One cached schema per aid, replaced on change; no unbounded cache for dynamic declarations.
    let lastKey;
    let validator;
    let schema;
    async function prepare(args = {}) {
        const candidate = await resolveSchema(args);
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || candidate.type !== 'object') throw new Error('Aid input schema must describe an object');
        const key = JSON.stringify(candidate);
        if (key !== lastKey) {
            const ajv = new Ajv({ strictSchema: true, strictTypes: false, strictTuples: false, allowUnionTypes: true, ownProperties: true, addUsedSchema: false });
            addFormats(ajv);
            const next = ajv.compile(candidate);
            if (next.$async) throw new Error('Async aid schemas are unsupported');
            schema = JSON.parse(key);
            validator = next;
            lastKey = key;
        }
        return { schema: structuredClone(schema), validator };
    }
    async function getSchema(args = {}) {
        return (await prepare(args)).schema;
    }
    async function invoke(handler, context, args) {
        let prepared;
        try {
            prepared = await prepare();
        } catch {
            return invalid('invalid_tool_schema');
        }
        const parameters = args[0]?.parameters === undefined ? {} : args[0].parameters;
        if (!prepared.validator(parameters)) return invalid('invalid_arguments');
        return await handler.apply(context, args);
    }
    return { getSchema, invoke };
}

export async function normalizeSchema(exports, evaluate) {
    const { inputSchema, parameters, properties, required, additionalProperties } = exports;
    if (inputSchema !== undefined) {
        const schema = await evaluate(inputSchema);
        if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('Invalid aid input schema');
        return { type: 'object', additionalProperties: false, ...schema };
    }
    if (parameters !== undefined) {
        const definitions = await evaluate(parameters);
        const fields = {};
        const mandatory = [];
        for (const [name, definition] of Object.entries(definitions)) {
            if (typeof definition === 'string') fields[name] = { type: definition };
            else {
                const { required: needed, mandatory: neededLegacy, ...field } = definition;
                fields[name] = { type: 'string', ...field };
                if (needed || neededLegacy) mandatory.push(name);
            }
        }
        return { type: 'object', properties: fields, required: mandatory, additionalProperties: additionalProperties ?? false };
    }
    const fields = properties === undefined ? {} : await evaluate(properties);
    return { type: 'object', properties: fields, required: required === undefined ? Object.keys(fields) : await evaluate(required), additionalProperties: additionalProperties === undefined ? false : await evaluate(additionalProperties) };
}
