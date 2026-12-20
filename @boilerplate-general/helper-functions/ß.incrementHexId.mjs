// @DOC Increments hex ID string by one
// NO CONSUMER: nothing in the framework or the applications calls ß.incrementHexId. It stays published on purpose; drop this line with the first caller.
export default function incrementHexId(hexString) {
    return (BigInt(`0x${hexString}`) + BigInt(1)).toString(16).padStart(24, '0');
}