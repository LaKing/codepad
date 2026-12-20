// @DOC Sessions datapoint definition - reads directly from fastify-mongo-store
export default async function () {
    const name = "¤¤&en Sessions ¤¤&hu Munkamenetek ¤¤";
    const readonly = true;

    const format = {
        sid: {
            is: "v-text-field",
            type: "String",
            name: "Session ID",
            vuetify: {
                readonly,
                label: "¤¤&en Session ID ¤¤&hu Munkamenet ID ¤¤",
            },
            facade: {
                headline: "SID",
            },
        },
        session: {
            is: "v-textarea",
            type: "String",
            name: "Session Data",
            vuetify: {
                readonly,
                label: "¤¤&en Session Data ¤¤&hu Munkamenet adatok ¤¤",
            },
        },
    };

    const flags = { rawjson: true };

    return {
        database: "system",
        collection: "sessions",
        mongoDatabase: "__fastify_sessions",
        mongoCollection: ß.STARTER,
        name,
        format,
        flags,
        readonly,
    };
}
