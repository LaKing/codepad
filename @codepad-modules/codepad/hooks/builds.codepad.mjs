// @DOC Build hook that registers the codepad build configuration with access conditions
// @hook-optional(builds) optional build registration hook; builder uses thread build config directly when unused
// Returns module name with session-based access control (currently allows all sessions)
export default async function () {
    return {
        [this.module]: {
            if: function requestCondition({ session }) {
                return true;
            },
        },
    };
}
