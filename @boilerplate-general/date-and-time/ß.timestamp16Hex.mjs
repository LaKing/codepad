// @DOC Returns 16-char hex timestamp (8 unix + 8 nanoseconds)
// NO CONSUMER: nothing in the framework or the applications calls ß.timestamp16Hex. It stays published on purpose; drop this line with the first caller.
export default function timestamp16Hex() {
    // UNIX timestamp in seconds
    const unixTimestamp = Math.floor(Date.now() / 1000)
        .toString(16)
        .padStart(8, "0");
    const [hrSeconds, hrNanoseconds] = process.hrtime();
    // Fraction of seconds, extracted by taking the remainder of the division by 1000
    const nanoTimestamp = hrNanoseconds.toString(16).padStart(8, "0");

    return unixTimestamp + nanoTimestamp;
}
