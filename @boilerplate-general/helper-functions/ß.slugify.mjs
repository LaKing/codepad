// @DOC Converts string to URL-safe slug format
export default function slugify(str, sc = "-") {
    //if (!str) return '';
    str = String(str);
    const charMap = {
        á: "a",
        ä: "a",
        â: "a",
        à: "a",
        ã: "a",
        å: "a",
        č: "c",
        ç: "c",
        ć: "c",
        ď: "d",
        é: "e",
        ě: "e",
        ë: "e",
        è: "e",
        ê: "e",
        ẽ: "e",
        ĕ: "e",
        ȇ: "e",
        í: "i",
        ì: "i",
        î: "i",
        ï: "i",
        ň: "n",
        ñ: "n",
        ó: "o",
        ö: "o",
        ő: "o",
        ò: "o",
        ô: "o",
        õ: "o",
        ø: "o",
        ř: "r",
        ŕ: "r",
        š: "s",
        ť: "t",
        ú: "u",
        ů: "u",
        ü: "u",
        ű: "u",
        ù: "u",
        û: "u",
        ý: "y",
        ÿ: "y",
        ž: "z",
        þ: "b",
        đ: "d",
        æ: "a",
        ß: "ss",
    };

    str = str
        .toLowerCase()
        .trim()
        .replace(/[áäâàãåčçćďéěëèêẽĕȇíìîïňñóöőòôõøřŕšťúůüűùûýÿžþđßæ]/g, (char) => charMap[char] || char);

    // Escape `sc` if it is a special regex character
    const escapedSc = sc.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");

    return str
        .replace(new RegExp(`[^a-z0-9${escapedSc}]`, "g"), sc) // Replace non-allowed chars with `sc`
        .replace(new RegExp(`${escapedSc}+`, "g"), sc) // Merge multiple `sc`
        .replace(new RegExp(`^${escapedSc}+|${escapedSc}+$`, "g"), ""); // Trim leading/trailing `sc`
}
