/**
 * Forge Resolver entry point (Member 3).
 * Wire @forge/resolver, @forge/api, and Custom Entity Store here once Forge CLI is linked.
 */
export { applyPlanUpdate, createReviewPublication, runCandidateSearch } from './service.js';

export async function handler(event: unknown): Promise<{ ok: boolean; message: string; event: unknown }> {
  return {
    ok: true,
    message: 'CaseFit Forge resolver skeleton ready. Wire @forge/resolver routes here.',
    event,
  };
}
