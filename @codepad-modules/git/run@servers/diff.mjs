// @DOC RPC handler to compute line-based diff between old and new content using the 'diff' library
// Returns array of { value, added, removed } parts for display
import { diffLines } from "diff";

export default function highlightDiff({ oldContent, newContent }) {
    const diff = diffLines(oldContent, newContent);
    return {
        difference: diff.map((part) => ({
            value: part.value,
            added: part.added,
            removed: part.removed,
        })),
    };
}
