// Preloaded with NODE_OPTIONS=--require: the CLI then reads FAKE_NODE_VERSION as
// the running Node's version. The interpreter itself stays the real one.
Object.defineProperty(process.versions, "node", { value: process.env.FAKE_NODE_VERSION });
