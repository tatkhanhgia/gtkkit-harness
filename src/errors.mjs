// KitError = refusal or operational failure (exit 1); UsageError = bad invocation (exit 2).
export class KitError extends Error {}
export class UsageError extends Error {}
