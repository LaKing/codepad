// @DOC Converts 16-char hex timestamp to Date object
// NO CONSUMER: nothing in the framework or the applications calls ß.dateFromHex. It stays published on purpose; drop this line with the first caller.
export default function datefrom16Hex(timestampHex) {
    const unixTimestampHex = timestampHex.substring(0, 8);
    //const nanoTimestampHex = timestampHex.substring(8, 16);

    const unixTimestamp = parseInt(unixTimestampHex, 16);
    //const nanoTimestamp = parseInt(nanoTimestampHex, 16);

    const date = new Date(unixTimestamp * 1000);
    return date;
}
