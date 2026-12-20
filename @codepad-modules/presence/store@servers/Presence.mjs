// @DOC Server-side presence state - tracks connected users, their cursors, and which pads they have open

const COLORS = ["#E06C75", "#61AFEF", "#98C379", "#E5C07B", "#C678DD", "#56B6C2", "#D19A66", "#BE5046", "#7EC8E3", "#A8D08D"];

let nextColorIndex = 0;

// sid -> { username, colorIndex, pad, cursor: { head, anchor } }
const presenceMap = new Map();

// pad (absolute path) -> Set<sid>
const padIndex = new Map();

function join(sid, username) {
    if (presenceMap.has(sid)) return presenceMap.get(sid);
    const entry = { username: username || "anonymous", colorIndex: nextColorIndex++ % COLORS.length, pad: null, cursor: null };
    presenceMap.set(sid, entry);
    return entry;
}

function updateCursor(sid, { pad, cursor }) {
    const entry = presenceMap.get(sid);
    if (!entry) return {};
    const oldPad = entry.pad;

    // Remove from old pad index
    if (oldPad && padIndex.has(oldPad)) {
        padIndex.get(oldPad).delete(sid);
        if (padIndex.get(oldPad).size === 0) padIndex.delete(oldPad);
    }

    entry.pad = pad;
    entry.cursor = cursor;

    // Add to new pad index
    if (pad) {
        if (!padIndex.has(pad)) padIndex.set(pad, new Set());
        padIndex.get(pad).add(sid);
    }

    return { oldPad, newPad: pad };
}

function leavePad(sid) {
    const entry = presenceMap.get(sid);
    if (!entry) return null;
    const oldPad = entry.pad;

    if (oldPad && padIndex.has(oldPad)) {
        padIndex.get(oldPad).delete(sid);
        if (padIndex.get(oldPad).size === 0) padIndex.delete(oldPad);
    }

    entry.pad = null;
    entry.cursor = null;
    return oldPad;
}

function disconnect(sid) {
    const oldPad = leavePad(sid);
    presenceMap.delete(sid);
    return oldPad;
}

function getPadPresence(padKey) {
    const sids = padIndex.get(padKey);
    if (!sids) return [];
    const users = [];
    for (const sid of sids) {
        const entry = presenceMap.get(sid);
        if (entry) users.push({ sid, username: entry.username, colorIndex: entry.colorIndex, cursor: entry.cursor });
    }
    return users;
}

function getGlobalPresence() {
    const result = [];
    for (const [sid, entry] of presenceMap) {
        result.push({ sid, username: entry.username, colorIndex: entry.colorIndex, pad: entry.pad, cursor: entry.cursor });
    }
    return result;
}

function getFilePresence() {
    const result = {};
    for (const [pad, sids] of padIndex) {
        const users = [];
        for (const sid of sids) {
            const entry = presenceMap.get(sid);
            if (entry) users.push({ sid, username: entry.username, colorIndex: entry.colorIndex });
        }
        if (users.length > 0) result[pad] = users;
    }
    return result;
}

function getColors() {
    return COLORS;
}

export { getColors, join, updateCursor, leavePad, disconnect, getPadPresence, getGlobalPresence, getFilePresence };
