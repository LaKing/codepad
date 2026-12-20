// @DOC Creates the HTML transform for the public settings of one instance and build.
export function pageTransform({ HOSTNAME, INSTANCE_TAG = "", GOOGLE_CLIENT_ID, PRIVACY_NOTICE }) {
    // Script data is raw text. Escape every '<' to prevent an embedded closing tag. A callback keeps '$&' literal.
    const data = JSON.stringify({ HOSTNAME, INSTANCE_TAG, GOOGLE_CLIENT_ID, PRIVACY_NOTICE }).replaceAll("<", "\\u003c");
    return (html) => html.replace(/<\/head>/i, () => '<script type="application/json" id="bp-runtime">' + data + "</script>\n</head>");
}

export default async function (buildname) {
    // @hook-optional(loginPageConfig) Deployments without login modules have no providers.
    const login = buildname === "login" ? await ß.hooks.loginPageConfig?.() : undefined;
    return pageTransform({ ...login, HOSTNAME: ß.HOSTNAME, INSTANCE_TAG: ß.INSTANCE_TAG || "" });
}
