// Rewrite a JSON text to hold `doc`, copying the original bytes of everything
// that did not change. `text` must already be valid JSON (see parseStrict). The
// caller checks that the result parses back to `doc`.

const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// {start, end, kind: "{" | "[" | undefined, children: [{key, start, nameEnd, end, node}]}
function parseTree(tokens) {
  let i = 0;
  const value = () => {
    const open = tokens[i++];
    if (open.t !== "{" && open.t !== "[") return { start: open.start, end: open.end };
    const children = [];
    while (tokens[i].t !== "}" && tokens[i].t !== "]") {
      if (tokens[i].t === ",") i++;
      else if (open.t === "{") {
        const name = tokens[i];
        i += 2; // the name and ":"
        const node = value();
        children.push({ key: JSON.parse(name.t), start: name.start, nameEnd: name.end, end: node.end, node });
      } else {
        const node = value();
        children.push({ start: node.start, end: node.end, node });
      }
    }
    return { start: open.start, end: tokens[i++].end, kind: open.t, children };
  };
  return value();
}

export function splice(text, doc) {
  const tokens = [...text.matchAll(TOKEN)].map((m) => ({ t: m[0], start: m.index, end: m.index + m[0].length }));
  const minified = tokens.map((t) => t.t).join("") === text.trim();
  const unit = text.match(/^[ \t]+(?=\S)/m)?.[0] ?? "  ";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const slice = (node) => text.slice(node.start, node.end);
  const same = (value, node) => JSON.stringify(value) === JSON.stringify(JSON.parse(slice(node)));
  const lineIndent = (pos) => text.slice(text.lastIndexOf("\n", pos - 1) + 1).match(/^[ \t]*/)[0];

  // A value the file does not have yet, in the style of the container it joins.
  const fresh = (value, inline, indent) => {
    if (!inline) return JSON.stringify(value, null, unit).replaceAll("\n", eol + indent);
    if (minified) return JSON.stringify(value);
    return JSON.stringify(value, null, 1).replace(/,\n */g, ", ").replace(/\n */g, "");
  };

  const render = (value, node, parentInline) => {
    if (same(value, node)) return slice(node);
    const kind = Array.isArray(value) ? "[" : isObject(value) ? "{" : null;
    // Nothing to copy from: another type, or empty before or after.
    if (!kind || kind !== node.kind || node.children.length === 0 || Object.keys(value).length === 0) {
      return fresh(value, parentInline, lineIndent(node.start));
    }

    const { children } = node;
    const inline = !slice(node).includes("\n");
    const head = text.slice(node.start + 1, children[0].start);
    const indent = head.includes("\n") ? head.slice(head.lastIndexOf("\n") + 1) : lineIndent(node.start);
    const before = (i) => text.slice(children[i - 1].end, children[i].start);
    const typical =
      children.length > 1 ? before(children.length - 1)
        : head.includes("\n") ? `,${eol}${indent}`
          : minified ? "," : ", ";

    const parts = []; // {from: original child index or -1, text}
    if (kind === "{") {
      children.forEach((c, from) => {
        if (!Object.hasOwn(value, c.key)) return;
        const prefix = text.slice(c.start, c.node.start);
        parts.push({ from, text: prefix + render(value[c.key], c.node, inline) });
      });
      const colon = text.slice(children[0].nameEnd, children[0].node.start);
      const known = new Set(children.map((c) => c.key));
      for (const key of Object.keys(value).filter((k) => !known.has(k))) {
        parts.push({ from: -1, text: JSON.stringify(key) + colon + fresh(value[key], inline, indent) });
      }
    } else {
      let next = 0;
      for (const element of value) {
        const from = children.findIndex((c, i) => i >= next && same(element, c.node));
        if (from === -1) parts.push({ from, text: fresh(element, inline, indent) });
        else {
          next = from + 1;
          parts.push({ from, text: slice(children[from]) });
        }
      }
    }

    const body = parts.map((p, i) => (i === 0 ? "" : p.from > 0 ? before(p.from) : typical) + p.text).join("");
    const tail = text.slice(children.at(-1).end, node.end - 1);
    return kind + head + body + tail + (kind === "{" ? "}" : "]");
  };

  const root = parseTree(tokens);
  return text.slice(0, root.start) + render(doc, root, false) + text.slice(root.end);
}
