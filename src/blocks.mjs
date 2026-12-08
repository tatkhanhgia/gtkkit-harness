// Host marker blocks. One block per module per host file:
//   <!-- harness-kit:begin <id> --> ... <!-- harness-kit:end <id> -->
// A new block is prepended as block + "\n\n", and that separator is recorded so
// removal restores the original host bytes exactly.

import { KitError } from "./errors.mjs";
import { sha256 } from "./fsafe.mjs";

export const SEPARATORS = ["\n", "\n\n"];
export const MARKER_PREFIX = /<!-- harness-kit:(?:begin|end)/;
const MARKER = /<!-- harness-kit:(begin|end)(?: ([a-z][a-z0-9-]*))? -->/g;

export const renderBlock = (id, body) =>
  `<!-- harness-kit:begin ${id} -->\n${body}\n<!-- harness-kit:end ${id} -->`;

// Map of module id -> {start, end, sha}. Blocks must be flat, ordered pairs;
// duplicate, orphan, reversed, nested or id-less markers throw.
export function parseBlocks(text, hostPath) {
  const fail = (why) => {
    throw new KitError(`${hostPath}: invalid marker structure: ${why} — resolve manually`);
  };
  const blocks = new Map();
  let open = null;
  for (const m of text.matchAll(MARKER)) {
    const [marker, kind, id] = m;
    if (!id) fail(`marker without a module id (harness-kit 0.1.x?): ${marker}`);
    if (kind === "begin") {
      if (open) fail(`begin ${id} inside the block of ${open.id}`);
      if (blocks.has(id)) fail(`duplicate begin marker for ${id}`);
      open = { id, start: m.index, innerStart: m.index + marker.length };
    } else {
      if (!open || open.id !== id) fail(`end marker for ${id} without a matching begin marker`);
      let inner = text.slice(open.innerStart, m.index);
      if (inner.startsWith("\n")) inner = inner.slice(1);
      if (inner.endsWith("\n")) inner = inner.slice(0, -1);
      blocks.set(id, { start: open.start, end: m.index + marker.length, sha: sha256(inner) });
      open = null;
    }
  }
  if (open) fail(`begin marker for ${open.id} has no end marker`);
  return blocks;
}

export const replaceBlock = (text, region, block) =>
  text.slice(0, region.start) + block + text.slice(region.end);

// Remove the block and the recorded separator, only if it still follows.
export function stripBlock(text, region, separator) {
  let after = region.end;
  if (text.startsWith(separator, after)) after += separator.length;
  return text.slice(0, region.start) + text.slice(after);
}
