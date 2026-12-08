// A small Markdown renderer for the conversation text agents and users write: headings, fenced
// code, lists (nested, ordered, tasks), block quotes, tables, rules, and inline code, emphasis,
// strikethrough and links. It builds DOM nodes, never parses HTML, so archived text cannot inject
// markup. A single newline inside a paragraph is kept as a line break, as chat text means it.
// options.cite(id), when given, renders a memo citation [m:<id>].

function el(tag, attrs, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) if (value !== null && value !== undefined) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// ---------- inline ----------
const INLINE = new RegExp([
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/.source,                       // 1, 2: code span
  /\*\*(?=\S)([\s\S]*?\S)\*\*/.source,                                // 3: strong
  /(?<![\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/.source, // 4: strong
  /\*(?=[^\s*])([\s\S]*?[^\s*])\*/.source,                            // 5: emphasis
  /(?<![\p{L}\p{N}_])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}_])/.source, // 6: emphasis
  /~~(?=\S)([\s\S]*?\S)~~/.source,                                    // 7: strikethrough
  /\[m:([a-z0-9]{5})\]/.source,                                       // 8: memo citation
  /\[([^\]\n]+)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/.source,          // 9, 10: link
  /<(https?:\/\/[^>\s]+)>/.source,                                    // 11: autolink
  /(https?:\/\/[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"，。；：！？、）」』])/.source, // 12: bare URL
  /\\([\\`*_{}[\]()#+\-.!|~<>])/.source,                              // 13: escape
].join("|"), "gu");

// Only web and mail links open; a path or anything else stays text, shown as code.
const safeHref = url => /^(https?:|mailto:)/iu.test(url) ? url : null;
const link = (url, children) => safeHref(url)
  ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, children)
  : el("span", { class: "md-path", title: url }, children);

function inline(text, options) {
  const out = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [, , code, strong1, strong2, em1, em2, del, cite, label, url, auto, bare, escaped] = match;
    if (code !== undefined) out.push(el("code", {}, [/^ .* $/su.test(code) ? code.slice(1, -1) : code]));
    else if (strong1 !== undefined || strong2 !== undefined) out.push(el("strong", {}, inline(strong1 ?? strong2, options)));
    else if (em1 !== undefined || em2 !== undefined) out.push(el("em", {}, inline(em1 ?? em2, options)));
    else if (del !== undefined) out.push(el("del", {}, inline(del, options)));
    else if (cite !== undefined) out.push(options.cite ? options.cite(cite) : match[0]);
    else if (label !== undefined) out.push(link(url, inline(label, options)));
    else if (auto !== undefined || bare !== undefined) out.push(link(auto ?? bare, [auto ?? bare]));
    else out.push(escaped);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ---------- blocks ----------
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/u;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/u;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/u;
const QUOTE = /^ {0,3}> ?/u;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?: +|$)/u;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/u;
const indentOf = line => line.length - line.trimStart().length;
const isTable = (lines, i) => lines[i].includes("|") && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && lines[i + 1].includes("-");
const startsBlock = (lines, i) => FENCE.test(lines[i]) || HEADING.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) || ITEM.test(lines[i]) || isTable(lines, i);

function cells(line) {
  const trimmed = line.trim().replace(/^\|/u, "").replace(/(?<!\\)\|$/u, "");
  return trimmed.split(/(?<!\\)\|/u).map(cell => cell.trim().replace(/\\\|/gu, "|"));
}

function table(lines, i, options) {
  const head = cells(lines[i]);
  const align = cells(lines[i + 1]).map(cell => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : null);
  const cell = (tag, text, index) => el(tag, align[index] ? { style: `text-align:${align[index]}` } : {}, inline(text, options));
  const rows = [];
  let next = i + 2;
  while (next < lines.length && lines[next].trim() && lines[next].includes("|")) rows.push(cells(lines[next++]));
  const node = el("div", { class: "md-table" }, [el("table", {}, [
    el("thead", {}, [el("tr", {}, head.map((text, index) => cell("th", text, index)))]),
    el("tbody", {}, rows.map(row => el("tr", {}, head.map((_, index) => cell("td", row[index] ?? "", index))))),
  ])]);
  return [node, next];
}

// One list: items at the first item's indentation and kind; each item's own lines (continuation,
// nested lists, blank lines inside it) are parsed again as blocks.
function list(lines, i, options) {
  const first = ITEM.exec(lines[i]);
  const indent = first[1].length;
  const ordered = /\d/u.test(first[2]);
  const items = [];
  while (i < lines.length) {
    const marker = ITEM.exec(lines[i]);
    if (!marker || marker[1].length !== indent || /\d/u.test(marker[2]) !== ordered) break;
    const body = [lines[i].slice(marker[0].length)];
    const inner = marker[0].length;
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        const next = lines.slice(i + 1).find(text => text.trim());
        if (next === undefined || indentOf(next) <= indent) break;
        body.push("");
        i += 1;
        continue;
      }
      const nested = ITEM.exec(line);
      if (nested && nested[1].length <= indent) break;
      if (!nested && indentOf(line) <= indent && startsBlock(lines, i)) break;
      body.push(line.slice(Math.min(indentOf(line), inner)));
      i += 1;
    }
    const task = /^\[([ xX])\]\s+/u.exec(body[0]);
    if (task) body[0] = body[0].slice(task[0].length);
    const content = blocks(body, options);
    const mark = task && (task[1] === " " ? "☐ " : "☑ ");
    if (mark && content.length) content[0].prepend(mark);
    else if (mark) content.push(mark);
    items.push(el("li", task ? { class: "md-task" } : {}, content));
  }
  const start = ordered ? Number.parseInt(first[2], 10) : null;
  return [el(ordered ? "ol" : "ul", start !== null && start !== 1 ? { start } : {}, items), i];
}

function blocks(lines, options) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[1][0] === "`" ? "`" : "~"}{${fence[1].length},}\\s*$`, "u");
      const body = [];
      for (i += 1; i < lines.length && !close.test(lines[i]); i += 1) body.push(lines[i]);
      i += 1;
      out.push(el("pre", {}, [el("code", fence[2] ? { "data-lang": fence[2] } : {}, [body.join("\n")])]));
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { out.push(el(`h${heading[1].length}`, {}, inline(heading[2], options))); i += 1; continue; }
    if (RULE.test(line)) { out.push(el("hr")); i += 1; continue; }
    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines, i))) body.push(lines[i++].replace(QUOTE, ""));
      out.push(el("blockquote", {}, blocks(body, options)));
      continue;
    }
    if (isTable(lines, i)) { const [node, next] = table(lines, i, options); out.push(node); i = next; continue; }
    if (ITEM.test(line)) { const [node, next] = list(lines, i, options); out.push(node); i = next; continue; }
    const text = [line.trim()];
    for (i += 1; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i += 1) text.push(lines[i].trim());
    out.push(el("p", {}, text.flatMap((part, index) => index ? [el("br"), ...inline(part, options)] : inline(part, options))));
  }
  return out;
}

export function markdown(text, options = {}) {
  return el("div", { class: "md" }, blocks(text.replace(/\r\n?/gu, "\n").split("\n"), options));
}
