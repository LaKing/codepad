// @DOC `ß.date(date)` returns yyyy-mm-dd format string

export default function date(date) {
    if (!date) date = new Date();

    let month = date.getMonth() + 1;
    if (month < 10) month = "0" + month;

    let day = date.getDate();
    if (day < 10) day = "0" + day;

    return date.getFullYear() + "-" + month + "-" + day;
}
