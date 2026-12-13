import { points, type Measurement, type Outcome, type Pair, type Plan } from "./model";

function delta(pair: Pair, scale: number) {
  const a = pair.before.value;
  const b = pair.after.value;
  return a === null || b === null ? null : (b - a) * scale;
}

function reliability(pair: Pair, plan: Plan, label: string) {
  const checks = [pair.before, pair.after];
  if (checks.some(p => p.value === null)) return [label + " is missing a usable value in one or both periods."];
  if (plan.source === "visibility") {
    if (checks.some(p => p.observations < 3 || p.days < Math.min(2, plan.days)))
      return [label + " needs at least three eligible observations across multiple days in both periods."];
    return [];
  }
  if (checks.some(p => p.days < plan.days)) return [label + " has missing reporting days. Omitted days cannot be assumed to be zero."];
  return [];
}

export function evaluate(plan: Plan, measurement: Measurement, other_changes: number, measured_at: number): Outcome {
  const scale = points(plan.metric) ? 100 : 1;
  const change = delta(measurement.primary, scale);
  const control_change = measurement.control ? delta(measurement.control, scale) : null;
  const net = change === null || (measurement.control && control_change === null) ? null : change - (control_change ?? 0);
  const net_change = net == null ? null : Number(net.toFixed(8));
  const warnings = [...measurement.warnings, ...reliability(measurement.primary, plan, "The main series")];
  if (measurement.control) warnings.push(...reliability(measurement.control, plan, "The comparison page"));
  const hit = net_change !== null && net_change * (plan.direction === "increase" ? 1 : -1) >= plan.minimum_change;
  const verdict = warnings.length || net_change === null ? "inconclusive" : hit ? "target_met" : "below_target";
  if (other_changes) warnings.push("Other recorded site changes overlap this test. Check them before interpreting the result.");
  return { ...measurement, warnings, change, control_change, net_change, verdict, other_changes, measured_at };
}
