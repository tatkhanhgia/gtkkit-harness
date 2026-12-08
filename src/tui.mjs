// Thin @clack/prompts wrapper over selection.mjs. Writes nothing itself.

import * as prompts from "@clack/prompts";
import { describeRun } from "./indexer.mjs";
import { installedIds } from "./manifest.mjs";
import { paramMatches } from "./registry.mjs";
import { initialChoices, leftOutNotes, planSummary, resolveSelection, tuiModel } from "./selection.mjs";
import { GUESSES } from "./suggest.mjs";

function cancelled() {
  prompts.cancel("Cancelled — nothing written.");
  return null;
}

// One text prompt per param of each newly selected module that --param did not
// give, prefilled with the last answer, a guess from the repository or the
// default. Returns {module: {name: value}}, or null when cancelled.
async function askParams(registry, ids, flags, suggested, previous) {
  const answers = {};
  for (const id of ids) {
    const mod = registry.modules.get(id);
    for (const spec of mod.params) {
      if (Object.hasOwn(flags[id] ?? {}, spec.name)) continue;
      const guess = suggested[id]?.[spec.name];
      const useGuess = guess !== undefined && paramMatches(spec, guess);
      const value = await prompts.text({
        message: `${mod.title}: ${spec.prompt}${useGuess ? ` (found in ${GUESSES[spec.suggest].from})` : ""}`,
        initialValue: previous[id]?.[spec.name] ?? (useGuess ? guess : spec.default),
        validate: (v) => (paramMatches(spec, v ?? "") ? undefined : `must match ${spec.pattern}`),
      });
      if (prompts.isCancel(value)) return null;
      answers[id] = { ...answers[id], [spec.name]: value ?? "" };
    }
  }
  return answers;
}

// Returns the plan to apply (it may carry refusals), or null when cancelled.
// A refused selection, or one the user wants to change at the plan, goes back
// to the picker with its ticks kept.
export async function chooseInteractively({ root, registry, manifest, planFor, suggest, flags, yes, dryRun }) {
  const model = tuiModel(registry);
  const hasOptions = Object.keys(model.groups).length > 0;
  prompts.intro(`harness-kit install${dryRun ? " (dry-run)" : ""}`);
  const required = model.required.map((m) => `${m.label} (${m.hint})`).join("\n");
  prompts.note(required || "(none)", "Always installed");

  let initialValues = initialChoices(registry, manifest);
  let answers = {};
  for (;;) {
    let picked = [];
    if (hasOptions) {
      picked = await prompts.groupMultiselect({
        message: "Optional modules (space toggles a module or a whole group, enter confirms)",
        options: model.groups,
        initialValues,
        required: false,
        selectableGroups: true,
      });
      if (prompts.isCancel(picked)) return cancelled();
    }

    const ids = resolveSelection(registry, picked);
    const added = ids.filter((id) => !installedIds(manifest).includes(id));
    const asked = await askParams(registry, added, flags, await suggest(added), answers);
    if (!asked) return cancelled();
    answers = { ...answers, ...asked };
    const plan = await planFor(ids, asked);
    if (plan.refusals.length > 0) {
      prompts.note(plan.refusals.map((r) => `- ${r}`).join("\n"), "This selection cannot be applied");
      if (!yes && hasOptions) {
        const again = await prompts.confirm({ message: "Go back and change the selection?" });
        if (prompts.isCancel(again)) return cancelled();
        if (again) {
          initialValues = picked;
          continue;
        }
      }
      prompts.outro("Nothing written.");
      return plan;
    }
    const shown = plan.actions.filter((a) => !a.internal);
    const lines = planSummary(registry, installedIds(manifest), ids, picked, shown);
    for (const r of plan.runs) lines.push(`run: ${await describeRun(root, r)}`);
    plan.notices.push(...leftOutNotes(registry, manifest, ids));
    prompts.note([...lines, ...plan.notices.map((n) => `note: ${n}`)].join("\n"), "Plan");
    if ((shown.length > 0 || plan.runs.length > 0) && !yes && !dryRun) {
      const next = await prompts.select({
        message: "Apply these changes?",
        options: [
          { value: "apply", label: "Apply" },
          ...(hasOptions ? [{ value: "back", label: "Go back and change the selection" }] : []),
          { value: "cancel", label: "Cancel, write nothing" },
        ],
      });
      if (prompts.isCancel(next) || next === "cancel") return cancelled();
      if (next === "back") {
        initialValues = picked;
        continue;
      }
    }
    prompts.outro(dryRun ? "Dry run." : "Applying.");
    return plan;
  }
}
