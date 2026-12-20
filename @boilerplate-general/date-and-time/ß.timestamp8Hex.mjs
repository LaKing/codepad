// @DOC Returns 8-char hex UNIX timestamp
// NO CONSUMER: nothing in the framework or the applications calls ß.timestamp8Hex. It stays published on purpose; drop this line with the first caller.
export default function timestamp8Hex() {
    // UNIX timestamp in seconds
    const unixTimestamp = Math.floor(Date.now() / 1000)
        .toString(16)
        .padStart(8, "0");

    return unixTimestamp;
}
