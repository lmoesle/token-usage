import source from './modelsDevPrices.json';
import previous from './previousTokenPrices.json';
import previousProviders from './previousTokenPriceProviders.json';
import retained from './retainedTokenPrices.json';
import preRefreshProviders from './preRefreshTokenPriceProviders.json';
import november3 from './november3TokenPriceAdditions.json';
import november18Providers from './november18TokenPriceProviders.json';
import december4Retained from './december4RetainedTokenPrices.json';
import december4Providers from './december4TokenPriceProviders.json';
import december8Retained from './december8RetainedTokenPrices.json';
import december8Providers from './december8TokenPriceProviders.json';
import december14Retained from './december14RetainedTokenPrices.json';
import december14Providers from './december14TokenPriceProviders.json';
import december21Retained from './december21RetainedTokenPrices.json';
import december21Providers from './december21TokenPriceProviders.json';
import december22Retained from './december22RetainedTokenPrices.json';
import december22Providers from './december22TokenPriceProviders.json';
import december23Retained from './december23RetainedTokenPrices.json';

// Public pricing, retrieved 2026-12-23:
// https://models.dev/api.json?type=all (332 providers, 10,874 base models)
// SHA-256: 53a573d698963c0969d32b6d9af186c9e5381b616ad4050606cc43f603918cc7.
// https://models.dev/experimental/v2.0/api.json (334 providers, 12,020 base models)
// SHA-256: d6a753b900250e3e706d2921e711370484f96a00ff308196ad1945be895ee3ac.
// modelsDevPrices.json merges the two by exact provider and model ID (336 providers, 12,161 rows).
// Use stable V1 for shared rows and its 189 experimental.modes entries (null if inherited).
// All 10,291 usable shared base costs agree. V2 also expresses conditional overrides and multipliers;
// do not infer new flat prices from those. Of 1,287 V2-only rows, 470 have both text token rates,
// 125 have non-token text units and none declare modes.
// For V2-only rows use canonical_id and cost.text input.price, input.cache.read and output.price;
// discard non-token units (e.g. character billing), but keep unpriced rows for explicit ID precedence.
// Use canonical_model_id for V1; both canonical IDs normalize to canonical. Sort by provider then ID.
// Opt-in OAuth plan catalogs are not part of the public default V2 response and add no paid token rates.
// previousTokenPrices.json is the pre-refresh 299-entry config, NOT generated from the new output.
// retainedTokenPrices.json records carried-forward rates from older snapshots and overrides
// earlier historical rates when an ID subsequently changed price before losing its source.
// preRefreshTokenPriceIds.json independently records all 3,957 pre-November IDs.
// Pre-November runtime JSON SHA-256: 367f39186fdfe04746db3e3fab7d30bf59e8c71aa043a862464dde3e1a29de30.
// november3TokenPriceAdditions.json independently records the 75 additional November 3 IDs,
// with their prices from the old runtime JSON and their provider from the exact old selector
// and minimized source at bc13bfb. Those two ID baselines cover all 4,032 pre-November 18 IDs.
// november18TokenPriceProviders.json records the 428 November 18 additions and the providers
// selected by the exact prior selector and minimized source at dabf68e, not by price matching.
// december4RetainedTokenPrices.json adds the missing last-known rates from the runtime at
// dabf68e (all 4,460 prior IDs; SHA-256: 9dadb29a8aaec9822f7d1db04b7c21b02b8f059785744f6c1840a5add352d7f2).
// december4TokenPriceProviders.json pins the 679 December 4 additions to the providers
// chosen by the exact prior selector and minimized source at a1ded1d, not by price matching.
// december8RetainedTokenPrices.json fills in only unavailable rates not already represented
// by the earlier historical fixtures, from the runtime at a1ded1d (5,139 IDs;
// SHA-256: e5a5bfaeeb5efd5a44ee8700ff7da41f2a88cfc1621001344a3a85d3aa39e978).
// december8TokenPriceProviders.json pins the 104 December 8 additions to the providers
// chosen by the exact prior selector and minimized source at 2acb1e5, not by price matching.
// december14RetainedTokenPrices.json fills in only unavailable rates not already represented
// by the earlier historical fixtures, from the runtime at 2acb1e5 (5,243 IDs;
// SHA-256: c7302fd2ba6f8c2cab5228e50cf02f3e3bfcd2e6226403ba8ac52057bef2022e).
// december14TokenPriceProviders.json pins the 102 December 14 additions to the providers
// chosen by the exact prior selector and minimized source at bdf66d2, not by price matching.
// december21RetainedTokenPrices.json fills in only unavailable last-known rates not already
// represented by the earlier historical fixtures, from the runtime at bdf66d2 (5,345 IDs;
// SHA-256: 0fd2ebff5db7ffaa9d30d930a09f977036542fb6b5a7c0de6e42bbc5bd30fb4b).
// december21TokenPriceProviders.json pins the 308 December 21 additions to the providers
// chosen by the exact prior selector and minimized source at 7ff9676, not by price matching.
// december22RetainedTokenPrices.json records six unavailable last-known rates not already
// represented by the earlier historical fixtures, from the runtime at 7ff9676 (5,653 IDs;
// SHA-256: 7a90d89b195efda737f80e90edeb3d0f540319d575940af93049f101b8606ff7).
// december22TokenPriceProviders.json pins the 57 December 22 additions to the providers
// chosen by the exact prior selector and minimized source at 911a9f8, not by price matching.
// december23RetainedTokenPrices.json records 35 unavailable last-known rates not already
// represented by the earlier historical fixtures, from the runtime at 911a9f8 (5,710 IDs;
// SHA-256: f168dbd9137addad053ddde24ce1d767a6e3a72ea4dbd211dfc6effda5537657).
// opencodeLegacyModelPrices.json and opencodeModelPrices.json are sanitized December 23
// captures of V1.19.6 `models --refresh --verbose` (86 models) and V2.6.7 `/api/model`
// (50 chat models; V2 does not support the V1 flags).
// They retain only provider/model IDs, upstream IDs and observed text costs (cache.read
// normalized to cache_read). All captured IDs had published rates; V1 OAuth zeros and V2
// empty OAuth prices never override those rates. Unpriced media entries are not free token entries.
// The local captures contain no new IDs or changed rates. All 43 new runtime IDs come from
// the public catalog, with 21 updated runtime rates and no removed IDs.
// USD/million text tokens; cache_read -> cached (omitted cache_read defaults to zero).
// Missing input/output is unpriced, not free. Tiers, cache writes and non-text rates are out of scope.
// Modes use ID-mode, inherit base costs unless overridden; explicit zeros remain zero.
// Within a provider, an explicit model ID takes precedence over any synthesized mode ID
// with the same spelling, regardless of source order; cross-provider ranking is unchanged.
// previousTokenPriceProviders.json pins all 299 previous IDs to their inferred provider.
// Mistral-family aliases use Mistral, dated Claude aliases Anthropic, GPT chat aliases OpenAI.
// Other prior six-provider IDs use their prior Zen/direct/Go lane. For ambiguous shared
// equal-price IDs, pin Zen (prior priority), except explicitly preserved OpenAI pro models.
// Historical chat-latest/jev/qwen3.7-max are inferred Zen aliases. These are continuity
// assumptions, not claims that old records contained provider metadata. Pins NEVER depend
// on current numeric equality. Missing/unpriced pinned sources retain historical prices.
// preRefreshTokenPriceProviders.json pins the other 3,650 traceable pre-November IDs
// by running the EXACT October 27 selector on its source fixture from commit
// e45387314d07edc8dce0e434d8ee9715cf311a86, not by price
// matching. The eight remaining old IDs have no traceable source; no provenance is
// invented for them. Additional missing/unpriced pinned sources also retain old rates.
// New IDs: Zen > originating provider > Go > other providers, then lexical provider ID.
// Originating providers are canonical-ID namespaces; a provider's own model/alias or
// a non-aliased model in that namespace is direct. OpenAI/Anthropic/Google/Mistral also
// publish older models without canonical metadata.
interface Cost { input?: number; output?: number; cache_read?: number }
interface SourceModel {
    provider: string;
    id: string;
    canonical?: string;
    cost: Cost;
    modes?: Record<string, Cost | null>;
}
export interface Candidate { provider: string; direct: boolean; rates: [number, number, number] }

// Canonical publisher namespaces which differ from models.dev provider IDs.
const originProviders: Record<string, string[]> = {
    amazon: ['amazon-bedrock'],
    ibm: ['watsonx'],
    'bytedance-seed': ['volcengine'],
    tencent: ['tencent-tokenhub'],
    inclusionai: ['bailing'],
    'arcee-ai': ['arcee'],
    fireworks: ['fireworks-ai'],
    'inference-net': ['inference'],
    zhipuai: ['zhipuai', 'zai']
};

export const sourceModels: SourceModel[] = source;
export function collectPriceCandidates(models: SourceModel[]) {
    const origins = new Set(['openai', 'anthropic', 'google', 'mistral', ...models
        .flatMap((model) => model.canonical ? [model.canonical.split('/')[0]] : [])]);
    const explicitIds = new Map<string, Set<string>>();
    for (const { provider, id } of models) {
        const ids = explicitIds.get(provider) ?? new Set<string>();
        ids.add(id);
        explicitIds.set(provider, ids);
    }
    const candidatesById = new Map<string, Candidate[]>();
    const sourceIds = new Set<string>();
    for (const model of models) {
        const variants: [string, Cost][] = [[model.id, model.cost]];
        for (const [mode, override] of Object.entries(model.modes ?? {})) {
            const id = `${model.id}-${mode}`;
            if (!explicitIds.get(model.provider)?.has(id)) {
                variants.push([id, { ...model.cost, ...override }]);
            }
        }
        for (const [id, cost] of variants) {
            sourceIds.add(id);
            if (cost.input === undefined || cost.output === undefined) continue;
            const origin = model.canonical?.split('/')[0];
            const direct = origin
                ? (originProviders[origin] ?? [origin]).includes(model.provider)
                : origins.has(model.provider);
            const candidates = candidatesById.get(id) ?? [];
            candidates.push({ provider: model.provider, direct, rates: [cost.input, cost.cache_read ?? 0, cost.output] });
            candidatesById.set(id, candidates);
        }
    }
    return { candidatesById, sourceIds };
}
const { candidatesById: priceCandidates, sourceIds } = collectPriceCandidates(sourceModels);
export { priceCandidates };

type PriceRow = [string, number, number, number];
export const previousTokenPrices = previous as PriceRow[];
export const previousTokenPriceProviders: Record<string, string> = previousProviders;
export const preRefreshTokenPriceProviders: Record<string, string> = preRefreshProviders;
export const november3TokenPriceAdditions = november3 as [string, string, number, number, number][];
export const november18TokenPriceProviders: Record<string, string> = november18Providers;
export const december4TokenPriceProviders: Record<string, string> = december4Providers;
export const december8TokenPriceProviders: Record<string, string> = december8Providers;
export const december14TokenPriceProviders: Record<string, string> = december14Providers;
export const december21TokenPriceProviders: Record<string, string> = december21Providers;
export const december22TokenPriceProviders: Record<string, string> = december22Providers;
const november3Providers = Object.fromEntries(november3TokenPriceAdditions.map(([id, provider]) => [id, provider]));
export const pinnedTokenPriceProviders: Record<string, string> = {
    ...preRefreshTokenPriceProviders, ...previousTokenPriceProviders, ...november3Providers, ...november18TokenPriceProviders,
    ...december4TokenPriceProviders, ...december8TokenPriceProviders, ...december14TokenPriceProviders,
    ...december21TokenPriceProviders, ...december22TokenPriceProviders
};
const november3Prices: PriceRow[] = november3TokenPriceAdditions.map(([id, , ...rates]) => [id, ...rates]);
const previousById = new Map([
    ...previousTokenPrices, ...retained as PriceRow[], ...november3Prices, ...december4Retained as PriceRow[],
    ...december8Retained as PriceRow[], ...december14Retained as PriceRow[], ...december21Retained as PriceRow[],
    ...december22Retained as PriceRow[], ...december23Retained as PriceRow[]
].map((row) => [row[0], row]));
function rank(candidate: Candidate): number {
    if (candidate.provider === 'opencode') return 0;
    if (candidate.direct) return 1;
    if (candidate.provider === 'opencode-go') return 2;
    return 3;
}
export function selectPriceCandidate(candidates: Candidate[], pinnedProvider?: string): Candidate | undefined {
    if (pinnedProvider !== undefined) return candidates.find((candidate) => candidate.provider === pinnedProvider);
    return [...candidates].sort((a, b) => rank(a) - rank(b) || (a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : 0))[0];
}
export const refreshedTokenPrices: PriceRow[] = [...priceCandidates].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .flatMap(([id, candidates]) => {
        const chosen = selectPriceCandidate(candidates, pinnedTokenPriceProviders[id]);
        return chosen ? [[id, ...chosen.rates] as PriceRow] : [];
    });
export const historicalTokenPrices = [...previousById.values()].filter(([id]) =>
    !selectPriceCandidate(priceCandidates.get(id) ?? [], pinnedTokenPriceProviders[id]));
export const unpricedModelIds = [...sourceIds].filter((id) => !priceCandidates.has(id) && !previousById.has(id));
