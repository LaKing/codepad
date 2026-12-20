// @DOC Returns true if running in CLI mode
// NO CONSUMER: nothing in the framework or the applications reads ß.CLI. It stays published on purpose; drop this line with the first caller.
import * as path from 'path';

export default () => {
    return (path.basename(process.argv[1]) === 'cli.mjs');
};