// @DOC Formats milliseconds duration as human-readable string
// NO CONSUMER: nothing in the framework or the applications calls ß.durationTime. It stays published on purpose; drop this line with the first caller.
export default function durationTime(duration) {
    //let milliseconds = Math.floor((duration % 1000) / 100);
    let seconds = Math.floor((duration / 1000) % 60);
    let minutes = Math.floor((duration / (1000 * 60)) % 60);
    let hours = Math.floor((duration / (1000 * 60 * 60)) % 24);
    let days = Math.floor((duration / (1000 * 60 * 60 * 24)) % 365);
    let years = Math.floor(duration / (1000 * 60 * 60 * 24 * 365));

    hours = hours < 10 ? "0" + hours : hours;
    minutes = minutes < 10 ? "0" + minutes : minutes;
    seconds = seconds < 10 ? "0" + seconds : seconds;

    if (years > 0) return years + "y " + days + "d " + hours + ":" + minutes + ":" + seconds;
    if (days > 0) return days + "d " + hours + ":" + minutes + ":" + seconds;

    return hours + ":" + minutes + ":" + seconds;
}
