// @DOC `ß.now(date)` returns yyyy.mm.dd hh:mm:ss format
export default function now(date) {
    if (!date) date = new Date();
    if (typeof date !== "object") date = new Date(date);

    let month = date.getMonth() + 1;
    if (month < 10) month = "0" + month;

    let day = date.getDate();
    if (day < 10) day = "0" + day;

    let hour = date.getHours();
    if (hour < 10) hour = "0" + hour;

    let min = date.getMinutes();
    if (min < 10) min = "0" + min;

    let sec = date.getSeconds();
    if (sec < 10) sec = "0" + sec;

    return date.getFullYear() + "." + month + "." + day + " " + hour + ":" + min + ":" + sec;
}
