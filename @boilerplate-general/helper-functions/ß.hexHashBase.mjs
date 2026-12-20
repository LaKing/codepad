// @DOC Generates numeric hash from string
// NO CONSUMER: nothing in the framework or the applications calls ß.hexHashBase. It stays published on purpose; drop this line with the first caller.
// ß.hexHash is the 8-hex-character form of the same hash.
export default function hexHash(s = "") {
    let h = 9;
    for (let i = 0; i < s.length; ) h = Math.imul(h ^ s.charCodeAt(i++), 9 ** 9);
    return Math.abs(h ^ (h >>> 9));
}
