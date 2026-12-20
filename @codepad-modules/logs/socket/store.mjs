// @DOC Socket handler for logs store - provides init handler to retrieve log content for a project
export default async function ({ _id, sid, lang }) {
    return {
        on: () => ({
            init: this.store.Logs,
        }),
    };
}
