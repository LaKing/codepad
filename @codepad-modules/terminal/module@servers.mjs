// @DOC Module definition for terminal - exposes TerminalSessions store for persistent PTY sessions
export default async function () {
    return {
        TerminalSessions: this.impose(this.store.TerminalSessions),
    };
}
