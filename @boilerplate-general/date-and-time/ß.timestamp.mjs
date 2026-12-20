// @DOC `ß.timestamp(date)` returns a timestamp with second precision (UNIX timestamp), if the argument date is is ommited, takes current time.
// NO CONSUMER: nothing in the framework or the applications calls ß.timestamp. It stays published on purpose; drop this line with the first caller.
export default function timestamp(date) {
    if (date) return Math.floor(new Date(date).getTime() / 1000);
    return Math.floor(new Date().getTime() / 1000);
}
