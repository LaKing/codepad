// @DOC Returns true if this instance runs in production mode
// See ß.DEV — one authority, the unit's NODE_ENV.
export default () => process.env.NODE_ENV === "production";
