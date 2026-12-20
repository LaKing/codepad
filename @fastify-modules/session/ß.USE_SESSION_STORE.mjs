// @DOC Returns the session store type to use
export default function() {
  // Check for mongodb?
  return ß.thread().session_store || "fastify-mongo-store";
}