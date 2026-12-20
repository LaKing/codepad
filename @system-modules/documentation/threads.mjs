// @DOC Documentation thread configuration
export default function () {
    return {
        doctag: {
            dependency: "builder",
            lifecycle: "task",
            logging_prefix: "Ⓓ",
            roles: {
                documentation: {
                },
            },
        },
    };
}
