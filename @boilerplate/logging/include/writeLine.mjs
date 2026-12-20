// @DOC The one write of log text to stdout or stderr: it never throws, writes whole lines in pieces a pipe takes all-or-nothing, waits a bounded time for a full non-blocking pipe and then drops the text, counting it; selftests observe every line here.
/* @DOC
## Writing a log line

Every logger and every fault report writes synchronously to fd 1 or 2, so the text is in the pipe before the next
statement runs and a process that exits right after loses nothing it logged. Under the launcher those two
descriptors are ONE pipe to `tee`, shared by the launcher, the master and every thread (`starter.sh`:
`exec > >(tee -a "$LOG") 2>&1`).

**Pitfall: the blocking mode belongs to that shared pipe, not to a process.** Any process that opens
`process.stdout` or `process.stderr` as a stream — a `console.log`, a Node warning — switches the pipe to
non-blocking for everybody; libuv switches it back whenever a child is spawned with inherited stdio. So the mode a
writer meets depends on what other processes did last. On a non-blocking pipe that is full (64 KiB on Linux) a bare
`writeSync` throws `EAGAIN` out of the logging call, and a text longer than the free space is written in part and
the rest is lost without a word.

**Pitfall: `console.*` is no way around it.** The stream queues what a full non-blocking pipe did not take, and
`process.exit()` discards the queue: a report printed with `console.error` just before an exit is lost exactly
when the log is busy (probed on Node 22: a 20 KiB report after 64 KiB of unread output never arrived). That is why
the fault sinks of `@boilerplate-general/debug-logging` write through here as well.

`writeLine(fd, text)` never throws in either mode and repeats until the whole text is written:

- **Pieces.** A text longer than `PIPE_BUF` (4096 bytes) is written in pieces that end at a line end. A pipe takes
  a write of at most `PIPE_BUF` bytes whole or not at all and never mixes it with another process's write, so
  lines stay whole however many threads write; only a single line longer than that can be cut or interleaved.
- **Full pipe.** On a non-blocking pipe that is full it waits, as a blocking pipe would, but for at most `limitMs`
  per text. What cannot be written in that time is dropped and counted; the next text that gets through is
  followed by a notice of how many were lost, which is a text of its own and may wait its `limitMs` too. While
  the pipe stays full, further texts are dropped without waiting again, so a reader that stopped cannot slow the
  application to one line per second; a reader that takes a little now and then can.
- **Patient.** `writeLine(fd, text, true)` waits its `limitMs` even when the pipe is known to be full: for the last
  words before an exit, after which there is nothing left to slow down. `patiently(fn)` makes every text written
  while `fn` runs patient: for a site that exits right after a report by a sink that otherwise goes on living (`đ`).
  The process-wide writer also appends a patient text to `<BPLOG>/last-words.<pid>.log`, at most 16 KB per process,
  so a process that only watches this one end can name the cause (@vue-modules/vite-hmr include/lastWords.mjs). Best
  effort: without the directory, or on any error, nothing is kept and the log line is unaffected. The pid is in the
  name because child processes inherit `BPLOG`.
- **Cut line.** A line cut short leaves its beginning in the pipe without a newline: the next write starts with a
  colour reset and a newline, so the fragment stays a line of its own.
- Any other write error (a closed pipe) drops the text silently and uncounted: there is nobody left to tell.

**Limitation: `limitMs` bounds the non-blocking mode only.** On a blocking pipe the kernel does the waiting inside
the write and no code here runs meanwhile; a reader that stopped holds the writing process for as long as it stays
stopped, as it always did. The reader is the launcher's `tee`: when it is gone the write fails (`EPIPE`) instead.

`captureLines(fn)` is the observation point for selftests: every text the process-wide writer is given passes
`fn(fd, text)` first, and one `fn` returns `true` for is not written. An ESM import binds `fs.writeSync`, so
nothing else in the process can see these writes. It sees what callers hand over, not the writer's own additions
(the loss notice, the repair of a cut line), and a line `fn` writes itself is not handed back to it. It runs in the
async context of the caller, so a selftest can take only the lines of its own context and let the rest through.
*/
import { appendFileSync, writeSync } from "node:fs";
import path from "node:path";

const cell = new Int32Array(new SharedArrayBuffer(4));
const CLEAR = "\x1b[0m";
// Linux PIPE_BUF: the largest write a pipe takes all-or-nothing, unmixed with another process's write.
const ATOMIC_BYTES = 4096;
const NEWLINE = 10;
// What became of a text: written whole, or not — because the pipe stayed full, or because the write failed otherwise.
const WRITTEN = 0;
const FULL = 1;
const FAILED = 2;

// A caller may hand over anything; a writer that never throws cannot let a Symbol or a null-prototype object fail
// in a string concatenation, nor an object whose conversion and whose tag both throw. The same text is what a
// capture sees and what is written.
function asText(value) {
    if (typeof value === "string") return value;
    try {
        return String(value);
    } catch {
        try {
            return Object.prototype.toString.call(value);
        } catch {
            return "[unprintable]";
        }
    }
}

// data ends with a newline. Each piece ends after a line end and is at most ATOMIC_BYTES long, except a single
// longer line, which stays one piece.
function pieces(data) {
    if (data.length <= ATOMIC_BYTES) return [data];
    const list = [];
    for (let start = 0, end; start < data.length; start = end) {
        end = data.length;
        if (end - start > ATOMIC_BYTES) {
            const fits = data.lastIndexOf(NEWLINE, start + ATOMIC_BYTES - 1);
            end = (fits >= start ? fits : data.indexOf(NEWLINE, start + ATOMIC_BYTES)) + 1;
        }
        list.push(data.subarray(start, end));
    }
    return list;
}

// write, wait, stepMs and limitMs are seams for the selftest (tester@dev/selftest@worker/log-write-full-pipe.mjs).
export function createLineWriter({ write = writeSync, wait = (ms) => Atomics.wait(cell, 0, 0, ms), stepMs = 5, limitMs = 1000 } = {}) {
    // The last text ran out its wait: do not wait again until a write takes something.
    let congested = false;
    // The beginning of a line sits in the pipe without its newline. One state for both descriptors, as the drop
    // count: under the launcher they are the same pipe.
    let torn = false;
    // Texts lost to a full pipe since the last notice.
    let dropped = 0;

    function put(fd, text, patient) {
        const data = Buffer.from((torn ? CLEAR + "\n" : "") + asText(text) + "\n");
        let waited = 0;
        for (const piece of pieces(data)) {
            let offset = 0;
            while (offset < piece.length) {
                let written = 0;
                try {
                    written = write(fd, piece, offset, piece.length - offset);
                } catch (e) {
                    if (e?.code !== "EAGAIN") {
                        torn ||= offset > 0;
                        return FAILED;
                    }
                }
                if (written > 0) {
                    offset += written;
                    congested = false;
                    continue;
                }
                if ((congested && !patient) || waited >= limitMs) {
                    congested = true;
                    torn ||= offset > 0;
                    return FULL;
                }
                wait(stepMs);
                waited += stepMs;
            }
            torn = false;
        }
        return WRITTEN;
    }

    // true when the whole text was written.
    return function writeLine(fd, text, patient = false) {
        const outcome = put(fd, text, patient);
        if (outcome !== WRITTEN) {
            if (outcome === FULL) dropped += 1;
            return false;
        }
        if (dropped > 0) {
            const lost = dropped;
            dropped = 0;
            if (put(fd, "\x1b[33m " + lost + " log line(s) were not written: the log pipe stayed full for " + limitMs + " ms " + CLEAR, false) !== WRITTEN) dropped = lost;
        }
        return true;
    };
}

// One drop count and one cut-line state for both descriptors, which are the same pipe.
const processWriter = createLineWriter();
let capture = null;
// The capture is being asked about a line: what it writes meanwhile goes to the log and is not handed back to it.
let asking = false;
// A patiently() call is running: whatever is written meanwhile is last words.
let lastWords = false;

const KEPT_BYTES = 16384;

// Appends last words to the process's own file; never throws. The parameters are seams for the selftest
// (tester@dev/selftest@worker/log-write-full-pipe.mjs), as createLineWriter's.
export function createWordsKeeper({ directory = () => process.env.BPLOG, append = appendFileSync, limit = KEPT_BYTES } = {}) {
    let kept = 0;
    return function keep(line) {
        try {
            const dir = directory();
            if (!dir || kept >= limit) return;
            const data = Buffer.from(line + "\n").subarray(0, limit - kept);
            kept += data.length;
            append(path.join(dir, `last-words.${process.pid}.log`), data);
        } catch {
            // the log line matters; its copy does not
        }
    };
}
const keepWords = createWordsKeeper();

// The process-wide writer, published as ß.LOGGING.writeLine.
export function writeLine(fd, text, patient = false) {
    const line = asText(text);
    if (capture !== null && !asking) {
        asking = true;
        try {
            if (capture(fd, line) === true) return true;
        } catch {
            // an observer that fails does not cost the line
        } finally {
            asking = false;
        }
    }
    if (patient || lastWords) keepWords(line);
    return processWriter(fd, line, patient || lastWords);
}

// Published as ß.LOGGING.patiently. Returns what fn returns. Synchronous by contract: the texts of an async fn
// are patient only up to its first await, and patience must not outlive the call in a process that lives on.
export function patiently(fn) {
    const before = lastWords;
    lastWords = true;
    try {
        return fn();
    } finally {
        lastWords = before;
    }
}

// Published as ß.LOGGING.captureLines. One capture at a time: a second one would silently take the first one's
// lines. Returns the release function.
export function captureLines(fn) {
    if (typeof fn !== "function") throw new TypeError("captureLines expects a function");
    if (capture !== null) throw new Error("captureLines: log lines are already being captured");
    capture = fn;
    return () => {
        if (capture === fn) capture = null;
    };
}

// Published as ß.LOGGING.WRITE_LINE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;
