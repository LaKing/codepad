// @DOC Hook to clean up terminal session viewers on socket disconnect

export default async function ({ sid }) {
    if (this.store?.TerminalSessions) {
        this.store.TerminalSessions.disconnect(sid);
    }
}
