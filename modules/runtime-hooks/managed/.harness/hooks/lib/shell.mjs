// Shared by the PreToolUse hooks: turns a shell tool call into simple commands.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
export const PREFIXES = new Set(["sudo", "env", "command", "nohup", "time", "timeout", "exec", "if", "then", "else", "while", "do", "{", "!"]);

// Splits a command line into simple commands, each a list of unquoted words.
// Heredoc bodies and redirections are data, not arguments, so both are dropped.
export function parse(script) {
  const text = script
    .replace(/\\\r?\n/g, " ")
    .replace(/<<-?[ \t]*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\n|$|\))/g, "$3");
  const commands = [[]];
  let word = null;
  let quote = "";
  let redirected = false;
  const endWord = () => {
    if (word === null) return;
    if (!redirected) commands.at(-1).push(word);
    word = null;
    redirected = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && '"\\$`'.includes(text[i + 1])) word += text[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= "";
    } else if (c === "\\") {
      word = (word ?? "") + (text[++i] ?? "");
    } else if (c === " " || c === "\t") {
      endWord();
    } else if (c === ">" || c === "<") {
      if (/^\d+$/.test(word)) word = null;
      endWord();
      while (">&|".includes(text[i + 1] || " ")) i++;
      redirected = true;
    } else if (";&|()\n`".includes(c)) {
      endWord();
      redirected = false;
      commands.push([]);
    } else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else {
      word = (word ?? "") + c;
    }
  }
  endWord();
  return commands.filter((words) => words.length);
}

// The hook payload on stdin, as { commands, cwd }. Throws on unreadable input.
export function readCall() {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const input = payload.tool_input;
  const command = input?.command ?? input?.cmd;
  // Codex may send an argv array instead of a command line.
  const commands = Array.isArray(command) ? [command.map(String)] : parse(typeof command === "string" ? command : "");
  return { commands, cwd: resolve(payload.cwd || ".", input?.workdir || ".") };
}
