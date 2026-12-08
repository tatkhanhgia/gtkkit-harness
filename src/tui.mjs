// Thin @clack/prompts wrapper over selection.mjs. Writes nothing itself.

import * as prompts from "@clack/prompts";
import { installedIds } from "./manifest.mjs";
import { paramMatches } from "./registry.mjs";
import { initialChoices, planSummary, resolveSelection, tuiModel } from "./selection.mjs";

function cancelled() {
  prompts.cancel("Cancelled — nothing written.");
  return null;
}

// One text prompt per param of each newly selected module that --param did not
// give. Returns {module: {name: value}}, or null when cancelled.
async function askParams(registry, ids, flags) {
  const answers = {};
  for (const id of ids) {
    const mod = registry.modules.get(id);
    for (const spec of mod.params) {
      if (Object.hasOwn(flags[id] ?? {}, spec.name)) continue;
      const value = await prompts.text({
        message: `${mod.title}: ${spec.prompt}`,
        initialValue: spec.default,
        validate: (v) => (paramMatches(spec, v ?? "") ? undefined : `must match ${spec.pattern}`),
      });
      if (prompts.isCancel(value)) return null;
      answers[id] = { ...answers[id], [spec.name]: value ?? "" };
    }
  }
  return answers;
}

// Returns the plan to apply (it may carry refusals), or null when cancelled.
export async function chooseInteractively({ registry, manifest, planFor, flags, yes, dryRun }) {
  const model = tuiModel(registry);
  prompts.intro(`harness-kit install${dryRun ? " (dry-run)" : ""}`);
  const required = model.required.map((m) => `${m.label} (${m.hint})`).join("\n");
  prompts.note(required || "(none)", "Always installed");

  let picked = [];
  if (model.options.length > 0) {
    picked = await prompts.multiselect({
      message: "Optional modules (space toggles, enter confirms)",
      options: model.options,
      initialValues: initialChoices(registry, manifest),
      required: false,
    });
    if (prompts.isCancel(picked)) return cancelled();
  }

  const ids = resolveSelection(registry, picked);
  const added = ids.filter((id) => !installedIds(manifest).includes(id));
  const answers = await askParams(registry, added, flags);
  if (!answers) return cancelled();
  const plan = await planFor(ids, answers);
  if (plan.refusals.length > 0) {
    prompts.outro("This selection cannot be applied.");
    return plan;
  }
  prompts.note(planSummary(registry, installedIds(manifest), ids, picked, plan.actions).join("\n"), "Plan");
  if (plan.actions.length > 0 && !yes && !dryRun) {
    const ok = await prompts.confirm({ message: "Apply these changes?" });
    if (prompts.isCancel(ok) || !ok) return cancelled();
  }
  prompts.outro(dryRun ? "Dry run." : "Applying.");
  return plan;
}
