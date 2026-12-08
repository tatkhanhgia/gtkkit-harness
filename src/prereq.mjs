// Looking for what the machine may lack. Nothing here starts a process, and a
// missing program never refuses a plan: the files can be written without it.

import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";

export const NODE_FIX = "install Node 24 LTS (https://nodejs.org)";

// Whether PATH holds an executable `command`. Relative entries do not count:
// the index run starts npx from another directory.
export function onPath(command) {
  const names = process.platform === "win32" ? [`${command}.exe`, `${command}.cmd`] : [command];
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));
  return dirs.some((dir) =>
    names.some((name) => {
      const file = path.join(dir, name);
      try {
        accessSync(file, constants.X_OK);
        return statSync(file).isFile();
      } catch {
        return false;
      }
    }),
  );
}
