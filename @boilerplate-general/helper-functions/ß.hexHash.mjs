// @DOC Generates 8-char hex hash from string
export default function hexHash(s = "") {
    let h = 9;
    for (let i = 0; i < s.length; ) h = Math.imul(h ^ s.charCodeAt(i++), 9 ** 9);
    return Math.abs(h ^ (h >>> 9))
        .toString(16)
        .padStart(8, "0")
        .substring(0, 8);
    // return 8 hex characters
}
