// @DOC Returns current thread name from process argv
export default function() {
    return process.argv[1].split('/').pop().split('.')[0];
}