// @DOC `ß.time(date)` returns hh:mm:ss format string
export default function time(date) {
    if (!date) date = new Date();

    let hour = date.getHours();
    if (hour < 10) hour = "0" + hour;

    let min = date.getMinutes();
    if (min < 10) min = "0" + min;

    let sec = date.getSeconds();
    if (sec < 10) sec = "0" + sec;

    return hour + ":" + min + ":" + sec;
}
