// Keep parsing in the mod. Highlight whole file versions before choosing diff
// rows: a hunk may start inside a comment, string, or embedded HTML.
const KEYWORDS = new Set("abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach from function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield __halt_compiler".split(" "));
const TYPES = new Set("bool boolean int integer float double string object mixed never void iterable self parent".split(" "));
const IDENT = /^[a-zA-Z_\x80-\uffff][\w\x80-\uffff]*/;

export function phpLines(source) {
  const rows = [];
  let php = false, mode = null, heredoc = null;
  for (const line of source.split("\n")) {
    const tokens = [];
    const push = (text, kind = null) => {
      if (!text) return;
      if (tokens.length && tokens[tokens.length - 1].kind === kind) tokens[tokens.length - 1].text += text;
      else tokens.push({ text, kind });
    };
    if (heredoc) {
      const end = /^\s*([a-zA-Z_]\w*)(?=[;,)}\]\s]|$)/.exec(line);
      if (end?.[1] !== heredoc) { push(line, "string"); rows.push(tokens); continue; }
      push(end[0], "string"); heredoc = null;
      // Continue lexing punctuation or expressions after the closing identifier.
    }
    let i = tokens.reduce((n, token) => n + token.text.length, 0);
    while (i < line.length) {
      const rest = line.slice(i);
      if (mode === "comment") {
        const end = line.indexOf("*/", i), stop = end < 0 ? line.length : end + 2;
        push(line.slice(i, stop), "comment"); i = stop;
        if (end >= 0) mode = null;
        continue;
      }
      if (mode) {
        const start = i;
        while (i < line.length) {
          const c = line[i++];
          if (c === "\\") { i = Math.min(i + 1, line.length); continue; }
          if (c === mode) { mode = null; break; }
        }
        push(line.slice(start, i), "string"); continue;
      }
      if (!php) {
        const tag = /<\?(?:php\b|=)/i.exec(rest);
        if (!tag) { push(rest); break; }
        push(rest.slice(0, tag.index)); push(tag[0], "keyword");
        i += tag.index + tag[0].length; php = true; continue;
      }
      if (rest.startsWith("?>")) { push("?>", "keyword"); i += 2; php = false; continue; }
      if (rest.startsWith("/*")) { push("/*", "comment"); i += 2; mode = "comment"; continue; }
      if (rest.startsWith("//") || (rest[0] === "#" && rest[1] !== "[")) {
        // A PHP close tag also ends a single-line comment.
        const end = rest.indexOf("?>");
        push(end < 0 ? rest : rest.slice(0, end), "comment");
        i = end < 0 ? line.length : i + end; continue;
      }
      const doc = /^<<<[ \t]*["']?([a-zA-Z_]\w*)["']?[ \t]*\r?$/.exec(rest);
      if (doc) { heredoc = doc[1]; push(rest, "string"); break; }
      if ("'\"`".includes(rest[0])) { mode = rest[0]; push(rest[0], "string"); i++; continue; }
      const variable = /^\$[a-zA-Z_\x80-\uffff][\w\x80-\uffff]*/.exec(rest);
      if (variable) { push(variable[0], "variable"); i += variable[0].length; continue; }
      const number = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?)/.exec(rest);
      if (number) { push(number[0], "number"); i += number[0].length; continue; }
      const word = IDENT.exec(rest);
      if (word) {
        const name = word[0], lower = name.toLowerCase();
        const member = /(?:->|\?->|::)\s*$/.test(line.slice(0, i));
        const kind = !member && KEYWORDS.has(lower) ? "keyword" : !member && TYPES.has(lower) ? "type"
          : /^(true|false|null)$/i.test(name) ? "constant" : /^\s*\(/.test(rest.slice(name.length)) ? "function" : null;
        push(name, kind); i += name.length; continue;
      }
      push(rest[0]); i++;
    }
    rows.push(tokens);
  }
  return rows;
}
