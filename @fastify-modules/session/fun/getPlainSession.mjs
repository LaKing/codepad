// @DOC Extracts session data without cookie property
export default function getPlainSession(session) {
    // Create an empty object to store the plain session data
    const plainSession = {};
    
    // Loop through session keys and copy everything except 'cookie'
    for (const key in session) {
        if (Object.prototype.hasOwnProperty.call(session, key) && key !== "cookie") {
            plainSession[key] = session[key];
        }
    }
    
    return plainSession;
}