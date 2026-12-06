/**
 * Every agent a budget or a model can be set for (`agent.budgets.stages`,
 * `agent.models`). On its own so the config loader can name them without
 * loading what decides between them (`stages.ts`).
 */
export const AGENT_NAMES = ["author", "implement", "execute", "heal", "defect"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];
