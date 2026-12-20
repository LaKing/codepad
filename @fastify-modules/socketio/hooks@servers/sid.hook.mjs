// @DOC Session ID hook runs socket handlers
export const index = 1000;

export default async function ({ sid }) {
    await this.run.handlers({ sid });
    return {};
}
