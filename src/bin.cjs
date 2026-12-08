#!/usr/bin/env node
// The installed `harness-kit` command. cli.mjs cannot check the Node version
// itself: on an old Node one of its static imports fails first, with an error
// about an export. So keep this file CommonJS and in old syntax.

"use strict";

var needed = require("../package.json").engines.node.replace(">=", "");

function older(have, want) {
  var a = have.split(".");
  var b = want.split(".");
  for (var i = 0; i < 3; i++) {
    var diff = parseInt(a[i], 10) - parseInt(b[i], 10);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

if (older(process.versions.node, needed)) {
  console.error(
    "harness-kit needs Node " + needed + " or newer and this is Node " + process.versions.node +
      ": install Node 24 LTS (https://nodejs.org), then run the command again."
  );
  process.exitCode = 1;
} else {
  import("./cli.mjs");
}
