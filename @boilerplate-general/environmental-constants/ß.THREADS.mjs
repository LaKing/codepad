// @DOC Object holding all thread configurations
// NO CONSUMER: nothing in the framework or the applications reads ß.THREADS; the kernel takes the thread table as an argument (core/init-threads.mjs) and publishes it as ß.thread() / ß.thread.list(). It stays published on purpose; drop this line with the first caller.
export default function () {
  	// populated by the starter.mjs
    return {};
}
