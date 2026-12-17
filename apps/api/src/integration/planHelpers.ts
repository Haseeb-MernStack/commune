/**
 * Helpers for the query plan tests. A plan is checked from the outside: which stages it uses and
 * how many documents it had to look at compared with how many it returned.
 */
type Plan = {
  stage?: string;
  inputStage?: unknown;
  inputStages?: unknown[];
  [key: string]: unknown;
};

export type Explained = {
  queryPlanner: { winningPlan: Plan };
  executionStats: { nReturned: number; totalDocsExamined: number; totalKeysExamined: number };
};

/** Every stage name in a plan, from the outermost to the innermost, across all branches. */
export function stagesOf(plan: Plan | undefined): string[] {
  if (!plan) return [];
  const children = [plan.inputStage, ...(plan.inputStages ?? [])].filter(Boolean) as Plan[];
  return [plan.stage ?? "?", ...children.flatMap((c) => stagesOf(c))];
}

export type PlanLimits = {
  /** The most documents the query may examine. Keep it close to the page size. */
  maxDocsExamined: number;
  /** Set to true for queries that are expected to sort in memory (there should be none). */
  allowMemorySort?: boolean;
};

/**
 * Throws an error that says what went wrong in plain words: a collection scan, an in-memory sort,
 * or too many documents examined, with the stages that were used.
 */
export function expectIndexScan(name: string, explained: Explained, limits: PlanLimits): void {
  const stages = stagesOf(explained.queryPlanner.winningPlan);
  const { nReturned, totalDocsExamined } = explained.executionStats;
  const problems: string[] = [];
  if (stages.includes("COLLSCAN")) {
    problems.push("it reads the whole collection (COLLSCAN): an index is missing or unusable");
  }
  if (!stages.includes("IXSCAN") && !stages.includes("COUNT_SCAN")) {
    problems.push("it does not use an index");
  }
  if (!limits.allowMemorySort && stages.includes("SORT")) {
    problems.push("it sorts in memory (SORT): the index does not match the sort order");
  }
  if (totalDocsExamined > limits.maxDocsExamined) {
    problems.push(
      `it examined ${totalDocsExamined} documents to return ${nReturned} (limit ${limits.maxDocsExamined})`,
    );
  }
  if (problems.length > 0) {
    throw new Error(
      `Query plan problem in "${name}": ${problems.join("; ")}. Stages: ${stages.join(" > ")}.`,
    );
  }
}
