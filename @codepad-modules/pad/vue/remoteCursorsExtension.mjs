// @DOC CodeMirror extension for rendering remote cursors and selections
import { StateField, StateEffect } from "@codemirror/state";
import { Decoration, WidgetType, EditorView } from "@codemirror/view";

const COLORS = ["#E06C75", "#61AFEF", "#98C379", "#E5C07B", "#C678DD", "#56B6C2", "#D19A66", "#BE5046", "#7EC8E3", "#A8D08D"];

// Effect to set remote cursors from presence data
const setRemoteCursors = StateEffect.define();

class CursorWidget extends WidgetType {
    constructor(color) {
        super();
        this.color = color;
    }

    toDOM() {
        const el = document.createElement("span");
        el.className = "remote-cursor-line";
        el.style.borderLeftColor = this.color;
        return el;
    }

    ignoreEvent() {
        return true;
    }
}

function buildDecorations(cursors, doc) {
    const decorations = [];
    const len = doc.length;

    for (const c of cursors) {
        if (!c.cursor) continue;
        const head = Math.min(Math.max(c.cursor.head, 0), len);
        const anchor = Math.min(Math.max(c.cursor.anchor, 0), len);
        const color = COLORS[c.colorIndex % COLORS.length];

        // Cursor widget at head position
        decorations.push({
            from: head,
            to: head,
            value: Decoration.widget({ widget: new CursorWidget(color), side: 1 }),
        });

        // Selection highlight if there is a range
        if (head !== anchor) {
            const from = Math.min(head, anchor);
            const to = Math.max(head, anchor);
            decorations.push({
                from,
                to,
                value: Decoration.mark({ class: "remote-selection", attributes: { style: `background-color: ${color}33` } }),
            });
        }
    }

    // Sort by from position for RangeSet
    decorations.sort((a, b) => a.from - b.from || (a.value.spec.widget ? 1 : 0) - (b.value.spec.widget ? 1 : 0));

    return Decoration.set(decorations.map((d) => d.value.range(d.from, d.to)));
}

const remoteCursorsField = StateField.define({
    create() {
        return Decoration.none;
    },
    update(decorations, tr) {
        for (const effect of tr.effects) {
            if (effect.is(setRemoteCursors)) {
                return buildDecorations(effect.value, tr.state.doc);
            }
        }
        // Map through document changes to keep positions valid
        if (tr.docChanged) {
            return decorations.map(tr.changes);
        }
        return decorations;
    },
    provide: (f) => EditorView.decorations.from(f),
});

export function remoteCursorsExtension() {
    return [remoteCursorsField];
}

export { setRemoteCursors };
