// @DOC Utility to convert ANSI escape sequences to HTML using ansi_up library
// Modifies links to open in new tab (target="_blank")
//import * as AU from "ansi_up";
import { AnsiUp } from 'ansi_up'

export default function (input) {
    const ansi_up = new AnsiUp(); //new AU.default.default();
    const find = "<a href=";
    const replace = '<a target="_blank" href=';
    const re = new RegExp(find, "g");

    return ansi_up.ansi_to_html(input).replace(re, replace);
}
