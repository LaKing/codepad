// @DOC RPC handler to read file content - normalizes Windows line endings to Unix
import { promises as fs } from 'fs';
import { access, constants } from 'fs/promises';

export default async function ({ file }) {
    if (!file) return {};

    // activeRoots(), not list(): a project that failed to activate is registered but never
    // initialized, and must not confer read/write authority over its tree.
    const roots = this.Projects.activeRoots();
    if (!this.Files.validatePath(file, roots)) {
        this.err("Path outside project boundary: " + file);
        return { err: "Invalid file path" };
    }

    let content = '';

    try {
        // Ensure the file exists by trying to access it
        await access(file, constants.F_OK);
      
        // Read the file content
        content = await fs.readFile(file, "utf8");
      	// if the file has windows newlines, replace them to linux newlines
    	content = content.replace(/\r\n/g, '\n');

    } catch (err) {
        // Log error if the file could not be accessed or read
        this.err("Could not read file " + file);
      	đ(err);
        return { err };
    }

    return { content  };
}

