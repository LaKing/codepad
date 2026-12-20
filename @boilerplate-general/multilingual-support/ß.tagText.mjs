// @DOC Composes the ¤¤&lang … ¤¤ string of a { lang: text } map; ß.translateString gives each text back exactly
//
// A text that itself holds `¤¤` is split between the two signs into chunks of the same language: each chunk then
// carries a single sign, so the parser finds no separator inside the text and joins the chunks back together.
// Pitfall: a text that starts or ends with `¤` is safe for the same reason it is padded by the tag and the space.
export default function tagText(texts) {
    return Object.entries(texts)
        .map(([lang, text]) =>
            String(text)
                .split(/(?<=¤)(?=¤)/)
                .map((part) => "¤¤&" + lang + " " + part + " ¤¤")
                .join(""),
        )
        .join("");
}
