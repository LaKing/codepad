// @DOC Deep clones objects, arrays, dates and BSON scalars recursively; SILENTLY returns undefined for anything it cannot clone (a function, or a value structuredClone throws on) — the caller owns the diagnosis

function bytesToHex(bytes) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cloneBson(value) {
    const mongodb = ß?.mongodb;
    if (!mongodb || !value || typeof value !== "object") return undefined;

    // BSON scalar whitelist (audit round 6): these report "[object Object]",
    // so the generic object branch would flatten them into plain objects —
    // which Mongo would store as SUBDOCUMENTS instead of typed values. Each
    // supported scalar is RECONSTRUCTED (never shared — Binary wraps a
    // mutable buffer, which gets copied); an unlisted _bsontype falls through
    // to the generic deep copy, exactly as before the whitelist existed.
    if (value._bsontype === "Long" && typeof value.low === "number" && typeof value.high === "number" && mongodb.Long) {
        return new mongodb.Long(value.low, value.high, value.unsigned === true);
    }
    if (value._bsontype === "Decimal128" && mongodb.Decimal128) {
        try { return mongodb.Decimal128.fromString(String(value)); } catch { return undefined; }
    }

    if (typeof value.toHexString === "function") {
        try {
            if (value.sub_type === 4 && mongodb.UUID?.createFromHexString) return mongodb.UUID.createFromHexString(value.toHexString(false));

            const hex = value.toHexString();
            if (mongodb.ObjectId?.isValid?.(hex)) return new mongodb.ObjectId(hex);
        } catch (e) {
            void e;
        }
    }

    const bytes = value.buffer;
    if (!(bytes instanceof Uint8Array)) return undefined;

    const hex = bytesToHex(bytes);
    if (bytes.length === 16 && (value.sub_type === 4 || value.position === 16) && mongodb.UUID?.createFromHexString) {
        return mongodb.UUID.createFromHexString(hex);
    }
    if (bytes.length === 12 && mongodb.ObjectId?.isValid?.(hex)) return new mongodb.ObjectId(hex);

    // Generic BSON Binary: reconstruct with a COPIED buffer — Binary wraps a
    // mutable Uint8Array, so sharing it would break clone isolation.
    if (value._bsontype === "Binary" && mongodb.Binary) {
        return new mongodb.Binary(Buffer.from(bytes), value.sub_type);
    }

    return undefined;
}

export default function clone(i) {
    try {
        const bsonClone = cloneBson(i);
        if (bsonClone !== undefined) return bsonClone;

        if (Object.prototype.toString.call(i) === "[object Null]") return null;
        if (Object.prototype.toString.call(i) === "[object Undefined]") return undefined;

        if (Object.prototype.toString.call(i) === "[object Array]") {
            return i.map((e) => clone(e));
        }
        if (Object.prototype.toString.call(i) === "[object Object]") {
            const copy = {};
            // defineProperty (not `copy[attr] = …`) so a literal "__proto__" DATA key stays data — a
            // bare assignment would run the __proto__ setter, dropping the key and/or mutating the
            // clone's prototype. B1-Database.2 round 2, finding 5.
            for (const attr in i) if (Object.prototype.hasOwnProperty.call(i, attr)) Object.defineProperty(copy, attr, { value: clone(i[attr]), enumerable: true, writable: true, configurable: true });
            return copy;
        }

        if (Object.prototype.toString.call(i) === "[object Date]") return new Date(i.getTime());
        if (Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]") {
            // SILENT refusal. A shared helper's log volume is set by its CALLERS, not
            // by itself: this pair of lines produced ~500 lines per boot, all of them
            // about a contract the @DOC line above states (log-noise-debt AC3).
            // Returning `undefined` IS the report — the caller knows what it passed
            // and is the only frame that can say whether dropping it matters. The
            // sibling `catch` below has always refused this way.
            return undefined;
        }
        return structuredClone(i);
    } catch {
        return;
    }
}
