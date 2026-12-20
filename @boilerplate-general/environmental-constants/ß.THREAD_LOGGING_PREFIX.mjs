// @DOC Generates unique logging prefix character for thread
const unpairedPunctuation = Array.from(
    { length: 26 },
    (_, i) => String.fromCodePoint(0x24d0 + i), // ⓐ–ⓩ
);

function hashStringToInt(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash); // A simple hash function using bitwise shifts
    }
    return Math.abs(hash); // Ensure the hash is a positive integer
}

function getUnpairedPunctuation(word) {
    const hash = hashStringToInt(word);
    const index = hash % unpairedPunctuation.length;
    return unpairedPunctuation[index];
}

export default function () {
    return ß.thread().logging_prefix || getUnpairedPunctuation(ß.THREAD);
}
