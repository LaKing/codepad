// @DOC Shell interface to canonical datastore paths, readiness checks and creation.
import { datastorePaths, assertDatastoreReady, createDatastore } from "../core/datastore-paths.mjs";

// The MongoDB data path for the ownership gate is resolved in-shell (datastore.sh bp_datastore_mongodb_data).
try {
    const command = process.argv[2];
    const paths = datastorePaths(process.argv[3]);
    if (command === "paths") process.stdout.write(Object.values(paths).join("\n") + "\n");
    else if (command === "check") assertDatastoreReady(paths);
    else if (command === "create") createDatastore(paths);
    else throw new Error("Expected paths, check or create");
} catch (error) {
    process.stderr.write("Datastore: " + error.message + "\n");
    process.exitCode = 1;
}
