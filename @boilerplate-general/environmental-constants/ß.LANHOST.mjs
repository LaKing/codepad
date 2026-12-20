// @DOC Returns true if hostname is a LAN IP address (RFC1918 ranges)
// NO CONSUMER: nothing in the framework or the applications reads ß.LANHOST. It stays published on purpose; drop this line with the first caller.
export default async function () {
    if (ß.HOSTNAME.startsWith("192.168.") || ß.HOSTNAME.startsWith("10.")) return true;
    // 172.16.0.0/12 is 172.16.x through 172.31.x: a ZeroTier 172.x host is a LAN host too.
    if (ß.HOSTNAME.startsWith("172.")) {
        const second = Number(ß.HOSTNAME.split(".")[1]);
        if (16 <= second && second <= 31) return true;
    }
    return false;
}
