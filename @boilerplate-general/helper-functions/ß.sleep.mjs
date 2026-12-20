// @DOC Async sleep for specified milliseconds
export default function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
