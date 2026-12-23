import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import preRefreshTokenPriceIds from './fixtures/preRefreshTokenPriceIds.json';
import opencodeLegacyModelPrices from './fixtures/opencodeLegacyModelPrices.json';
import opencodeModelPrices from './fixtures/opencodeModelPrices.json';
import { createTokenUsageCli, TokenUsageUseCase } from '../src/index';
import { LoadTokenPricesOutPort, LoadTokenUsageOutPort, ShowTokenUsageOutPort } from '../src/application/ports/out/tokenUsageOutPort';
import { createTimeRange, createTokenUsageReport, parseTimePeriod, TimeRange, TokenPrices, TokenUsageMeasurement, TokenUsageReport } from '../src/domain/tokenUsage';
import { OpencodeTokenUsageAdapter } from '../src/adapter/out/opencodeTokenUsageAdapter';
import { TokenPriceConfigAdapter } from '../src/adapter/out/tokenPriceConfigAdapter';
import { CodingAgentTokenUsageAdapter, CodingAgentUsageHandler } from '../src/adapter/out/codingAgentTokenUsageAdapter';
import { VibeTokenUsageAdapter } from '../src/adapter/out/vibeTokenUsageAdapter';
import { CodexTokenUsageAdapter } from '../src/adapter/out/codexTokenUsageAdapter';
import { JunieTokenUsageAdapter } from '../src/adapter/out/junieTokenUsageAdapter';
import { collectPriceCandidates, december4TokenPriceProviders, december8TokenPriceProviders, december14TokenPriceProviders, december21TokenPriceProviders, december22TokenPriceProviders, historicalTokenPrices, november3TokenPriceAdditions, november18TokenPriceProviders, pinnedTokenPriceProviders, preRefreshTokenPriceProviders, previousTokenPriceProviders, previousTokenPrices, priceCandidates, refreshedTokenPrices, selectPriceCandidate, sourceModels, unpricedModelIds } from './fixtures/refreshedTokenPrices';

describe('token usage domain', () => {
    test('creates a local time range for today only', () => {
        const now = new Date(2026, 5, 2, 13, 45, 0, 0);

        expect(createTimeRange('today', now)).toEqual({
            start: new Date(2026, 5, 2, 0, 0, 0, 0),
            endExclusive: new Date(2026, 5, 3, 0, 0, 0, 0)
        });
        expect(createTimeRange('daily', now)).toBeUndefined();
        expect(createTimeRange('weekly', now)).toBeUndefined();
        expect(createTimeRange('monthly', now)).toBeUndefined();
        expect(createTimeRange('yearly', now)).toBeUndefined();
    });

    test('rejects unsupported time periods', () => {
        expect(() => parseTimePeriod('hourly')).toThrow('Unsupported time period "hourly"');
    });

    test('aggregates measurements by date, agent and model', () => {
        const report = createTokenUsageReport('daily', [
            { date: '2026-05-26', agent: 'build', model: 'gpt-5.5', inputTokens: 10, outputTokens: 5, cachedTokens: 3 },
            { date: '2026-05-26', agent: 'build', model: 'gpt-5.5', inputTokens: 7, outputTokens: 1, cachedTokens: 2 },
            { date: '2026-05-26', agent: 'review', model: 'gpt-5.5', inputTokens: 4, outputTokens: 2, cachedTokens: 0 }
        ]);

        expect(report.entries).toEqual([
            { date: '2026-05-26', agent: 'build', model: 'gpt-5.5', inputTokens: 17, outputTokens: 6, cachedTokens: 5, totalTokens: 28, cost: 0 },
            { date: '2026-05-26', agent: 'review', model: 'gpt-5.5', inputTokens: 4, outputTokens: 2, cachedTokens: 0, totalTokens: 6, cost: 0 }
        ]);
        expect(report.total).toEqual({
            inputTokens: 21,
            outputTokens: 8,
            cachedTokens: 5,
            totalTokens: 34,
            cost: 0
        });
    });

    test('calculates costs from model token prices', () => {
        const report = createTokenUsageReport('daily', [
            { date: '2026-05-26', agent: 'opencode', model: 'gpt-5.5', inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 },
            { date: '2026-05-26', agent: 'opencode', model: 'unknown-model', inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 }
        ], undefined, {
            'gpt-5.5': { input: 5, cached: 0.5, output: 30 }
        });

        expect(report.entries).toEqual([
            { date: '2026-05-26', agent: 'opencode', model: 'gpt-5.5', inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000, totalTokens: 3_000_000, cost: 35.5 },
            { date: '2026-05-26', agent: 'opencode', model: 'unknown-model', inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000, totalTokens: 3_000_000, cost: 0 }
        ]);
        expect(report.total.cost).toBe(35.5);
    });

    test.each(['mistral-large-4-0', 'mistral-large-4-0-3'])(
        'uses major-version prices for %s without changing the reported model', (model) => {
            const measurement = { date: '2026-10-26', agent: 'vibe', model, inputTokens: 29_438, outputTokens: 9_620, cachedTokens: 139_104 };
            const report = createTokenUsageReport('daily', [measurement], undefined, {
                'mistral-large-4': { input: 1.36, cached: 0.14, output: 4.18 },
                'mistral-large': { input: 10, cached: 10, output: 10 }
            });

            expect(report.entries[0]).toEqual({ ...measurement, totalTokens: 178_162, cost: expect.any(Number) });
            expect(report.entries[0].cost).toBeCloseTo(0.09972184, 8);
            expect(report.total.cost).toBeCloseTo(0.09972184, 8);
            expect(measurement.model).toBe(model);
        }
    );

    test('falls back directly to the Mistral major version rather than an intermediate minor version', () => {
        const measurement = { date: '2026-10-26', agent: 'vibe', model: 'mistral-large-4-0-3', inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 };
        const prices = {
            'mistral-large-4': { input: 1.36, cached: 0.14, output: 4.18 },
            'mistral-large-4-0': { input: 2, cached: 0.2, output: 6 }
        };

        expect(createTokenUsageReport('daily', [measurement], undefined, prices).total.cost).toBeCloseTo(5.68);
        expect(createTokenUsageReport('daily', [measurement], undefined, {
            'mistral-large-4-0': prices['mistral-large-4-0']
        }).total.cost).toBe(0);
    });

    test.each(['mistral-large-4-0', 'mistral-large-4-0-3', 'mistral-large-4.1'])(
        'prefers exact prices for %s over major-version prices', (model) => {
            const report = createTokenUsageReport('daily', [
                { date: '2026-10-26', agent: 'vibe', model, inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 }
            ], undefined, {
                'mistral-large-4': { input: 1.36, cached: 0.14, output: 4.18 },
                [model]: { input: 2, cached: 0.2, output: 6 }
            });

            expect(report.total.cost).toBeCloseTo(8.2);
        }
    );

    test.each(['unknown', 'unknown-model', 'claude-large-4-0-3', 'mistral-unknown-4-0-3', 'mistral-large-40', 'mistral-large-41', 'mistral-large-4-latest', 'mistral-large-4-0-3:free', 'mistral/mistral-large-4-0', 'mistral-large-4@eu', 'mistral-large-4.', 'mistral-large-4--1', 'mistral-large-4.1beta'])(
        'does not infer prices for unrelated or unknown model %s', (model) => {
            const report = createTokenUsageReport('daily', [
                { date: '2026-10-26', agent: 'vibe', model, inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 }
            ], undefined, {
                'mistral-large-4': { input: 1.36, cached: 0.14, output: 4.18 },
                'claude-large-4': { input: 3, cached: 0.3, output: 15 }
            });

            expect(report.total.cost).toBe(0);
            expect(report.entries[0].model).toBe(model);
        }
    );

    test.each(['vibe', 'opencode'])('keeps original model groups and exact prices for domain inputs from %s', (agent) => {
        const base = { date: '2026-10-26', agent, inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 };
        const measurements = ['mistral-large-4', 'mistral-large-4-0', 'mistral-large-4.1'].map((model) => ({ ...base, model }));
        const original = measurements.map((measurement) => ({ ...measurement }));
        const report = createTokenUsageReport('daily', measurements, undefined, {
            'mistral-large-4': { input: 1, cached: 0, output: 0 },
            'mistral-large-4-0': { input: 2, cached: 0, output: 0 }
        });

        expect(report.entries).toEqual([
            { ...base, model: 'mistral-large-4', totalTokens: 1_000_000, cost: 1 },
            { ...base, model: 'mistral-large-4-0', totalTokens: 1_000_000, cost: 2 },
            { ...base, model: 'mistral-large-4.1', totalTokens: 1_000_000, cost: 0 }
        ]);
        expect(report.total.cost).toBe(3);
        expect(measurements).toEqual(original);
    });

    test.each([0, 1.5].flatMap((cost) => [false, true].map((reverse) => ({ cost, reverse }))))(
        'sums mixed recorded and estimated costs with recorded $cost and reverse order $reverse', ({ cost, reverse }) => {
            const base = { date: '2026-10-26', agent: 'opencode', model: 'plain-model', inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 };
            const measurements: TokenUsageMeasurement[] = [{ ...base, cost }, { ...base }];
            if (reverse) {
                measurements.reverse();
            }
            const original = measurements.map((measurement) => ({ ...measurement }));
            const report = createTokenUsageReport('daily', measurements, undefined, {
                'plain-model': { input: 1, cached: 2, output: 3 }
            });

            expect(report.entries).toEqual([{
                ...base, inputTokens: 2_000_000, outputTokens: 2_000_000,
                cachedTokens: 2_000_000, totalTokens: 6_000_000, cost: cost + 6
            }]);
            expect(report.total.cost).toBe(cost + 6);
            expect(measurements).toEqual(original);
        }
    );

    test.each(['mistral-large-3-0-3', 'mistral-medium-3-0'])('retains generic Mistral fallback pricing and raw model %s', (model) => {
        const report = createTokenUsageReport('daily', [
            { date: '2026-10-26', agent: 'vibe', model, inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 }
        ], undefined, {
            'mistral-large-3': { input: 1, cached: 2, output: 3 },
            'mistral-medium-3': { input: 1, cached: 2, output: 3 }
        });

        expect(report.entries[0].model).toBe(model);
        expect(report.total.cost).toBe(6);
    });

    test.each([0, 1.5])('preserves explicit measurement cost %s instead of Mistral fallback pricing', (cost) => {
        const report = createTokenUsageReport('daily', [
            { date: '2026-10-26', agent: 'vibe', model: 'mistral-large-4-0-3', inputTokens: 29_438, outputTokens: 9_620, cachedTokens: 139_104, cost }
        ], undefined, {
            'mistral-large-4': { input: 1.36, cached: 0.14, output: 4.18 }
        });

        expect(report.entries[0].cost).toBe(cost);
        expect(report.total.cost).toBe(cost);
    });

    test('groups all-time usage by the selected period', () => {
        const measurements: TokenUsageMeasurement[] = [
            { date: '2026-05-31', agent: 'opencode', model: 'gpt-5.5', inputTokens: 10, outputTokens: 1, cachedTokens: 0 },
            { date: '2026-06-01', agent: 'opencode', model: 'gpt-5.5', inputTokens: 20, outputTokens: 2, cachedTokens: 0 },
            { date: '2026-06-02', agent: 'opencode', model: 'gpt-5.5', inputTokens: 40, outputTokens: 4, cachedTokens: 0 },
            { date: '2027-01-01', agent: 'opencode', model: 'gpt-5.5', inputTokens: 30, outputTokens: 3, cachedTokens: 0 }
        ];

        expect(createTokenUsageReport('weekly', measurements).entries.map((entry) => ({ date: entry.date, totalTokens: entry.totalTokens }))).toEqual([
            { date: '2026-W22', totalTokens: 11 },
            { date: '2026-W23', totalTokens: 66 },
            { date: '2026-W53', totalTokens: 33 }
        ]);
        expect(createTokenUsageReport('monthly', measurements).entries.map((entry) => ({ date: entry.date, totalTokens: entry.totalTokens }))).toEqual([
            { date: '2026-05', totalTokens: 11 },
            { date: '2026-06', totalTokens: 66 },
            { date: '2027-01', totalTokens: 33 }
        ]);
        expect(createTokenUsageReport('yearly', measurements).entries.map((entry) => ({ date: entry.date, totalTokens: entry.totalTokens }))).toEqual([
            { date: '2026', totalTokens: 77 },
            { date: '2027', totalTokens: 33 }
        ]);
    });
});

describe('token usage use case', () => {
    test('loads measurements for today with a day filter and presents a report', async () => {
        const loader = new FakeTokenUsageLoader([
            { date: '2026-05-26', agent: 'build', model: 'gpt-5.5', inputTokens: 10, outputTokens: 1, cachedTokens: 2 }
        ]);
        const priceLoader = new FakeTokenPricesLoader({
            'gpt-5.5': { input: 5, cached: 0.5, output: 30 }
        });
        const presenter = new CapturingPresenter();
        const useCase = new TokenUsageUseCase(loader, priceLoader, presenter, () => new Date(2026, 4, 26, 12, 0, 0, 0));

        await useCase.viewTokenUsage({ timePeriod: 'today' });

        expect(loader.loadedRange).toEqual({
            start: new Date(2026, 4, 26, 0, 0, 0, 0),
            endExclusive: new Date(2026, 4, 27, 0, 0, 0, 0)
        });
        expect(presenter.report?.entries).toEqual([
            { date: '2026-05-26', agent: 'build', model: 'gpt-5.5', inputTokens: 10, outputTokens: 1, cachedTokens: 2, totalTokens: 13, cost: expect.any(Number) }
        ]);
        expect(presenter.report?.entries[0].cost).toBeCloseTo(0.000081);
    });

    test('loads all measurements for daily grouping', async () => {
        const loader = new FakeTokenUsageLoader([
            { date: '2026-05-26', agent: 'build', model: 'gpt-5.5', inputTokens: 10, outputTokens: 1, cachedTokens: 2 }
        ]);
        const presenter = new CapturingPresenter();
        const useCase = new TokenUsageUseCase(loader, new FakeTokenPricesLoader({}), presenter, () => new Date(2026, 4, 26, 12, 0, 0, 0));

        await useCase.viewTokenUsage({ timePeriod: 'daily' });

        expect(loader.loadedRange).toBeUndefined();
        expect(presenter.report?.period).toBe('daily');
    });
});

describe('token price config adapter', () => {
    function publishedLocalCost({ provider, id, modelID }: { provider: string; id: string; modelID: string }) {
        const explicit = sourceModels.find((model) => model.provider === provider && model.id === id);
        if (explicit || id === modelID) return explicit?.cost;

        const published = sourceModels.find((model) => model.provider === provider && model.id === modelID);

        const mode = id.slice(modelID.length + 1);
        expect(id.startsWith(`${modelID}-`)).toBe(true);
        expect(Object.hasOwn(published?.modes ?? {}, mode)).toBe(true);
        return { ...published?.cost, ...published?.modes?.[mode] };
    }

    test('loads configured model token prices', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices['gpt-5.5']).toEqual({ input: 5, cached: 0.5, output: 30 });
        expect(prices['gpt-5.6-sol']).toEqual({ input: 4, cached: 0.4, output: 20 });
        expect(prices['gpt-5.6-terra']).toEqual({ input: 2, cached: 0.2, output: 12 });
        expect(prices['gpt-5.6-luna']).toEqual({ input: 0.2, cached: 0.02, output: 1.2 });
        expect(prices['gpt-6-luna']).toEqual({ input: 0.1, cached: 0.01, output: 0.5 });
        expect(prices['gpt-6-sol']).toEqual({ input: 2, cached: 0.2, output: 10 });
        expect(prices['gpt-6.1-sol']).toEqual({ input: 2, cached: 0.1, output: 10 });
        expect(prices['claude-sonnet-4-5']).toEqual({ input: 3, cached: 0.3, output: 15 });
        expect(prices['deepseek-v4-flash']).toEqual({ input: 0.14, cached: 0.028, output: 0.28 });
        expect(prices['gemini-3-pro']).toEqual({ input: 2, cached: 0.2, output: 12 });
        expect(prices['glm-5']).toEqual({ input: 1, cached: 0.2, output: 3.2 });
        expect(prices['devstral-medium-latest']).toEqual({ input: 0.4, cached: 0, output: 2 });
        expect(prices['gpt-5.3-codex-spark']).toEqual({ input: 1.75, cached: 0.175, output: 14 });
        expect(prices['kimi-k2.5']).toEqual({ input: 0.6, cached: 0.1, output: 3 });
        expect(prices['minimax-m2.5']).toEqual({ input: 0.3, cached: 0.06, output: 1.2 });
        expect(prices['open-mixtral-8x22b']).toEqual({ input: 2, cached: 0, output: 6 });
        expect(prices['qwen3.6-plus']).toEqual({ input: 0.5, cached: 0.05, output: 3 });
        expect(Object.keys(prices)).toEqual(Object.keys(prices).sort());
        for (const price of Object.values(prices)) {
            expect(Object.keys(price)).toEqual(['input', 'cached', 'output']);
            for (const rate of Object.values(price)) {
                expect(Number.isFinite(rate)).toBe(true);
                expect(rate).toBeGreaterThanOrEqual(0);
            }
        }
    });

    test.each([
        ['claude-fable-5', 10, 1, 50],
        ['claude-fable-5-1', 10, 0.25, 50],
        ['claude-opus-5', 5, 0.5, 25],
        ['claude-opus-5-5', 4, 0.2, 20],
        ['claude-sonnet-5', 2, 0.2, 10],
        ['deepseek-v4-flash-vision-exp', 0.14, 0.028, 0.28],
        ['deepseek-v4-pro', 1.74, 0.145, 3.48],
        ['gemini-3.5-flash-lite', 0.3, 0.03, 2.5],
        ['gemini-3.6-flash', 0.75, 0.075, 3.75],
        ['gemini-3.7-flash', 0.75, 0.075, 3.75],
        ['gemini-3.8-flash', 0.75, 0.075, 3.75],
        ['glm-5.2', 1.4, 0.26, 4.4],
        ['glm-5.3', 0.56, 0.104, 1.76],
        ['glm-5.3-flash', 0.15, 0.03, 0.5],
        ['grok-4.5', 2, 0.3, 6],
        ['grok-4.6', 2, 0.5, 6],
        ['grok-4.7', 2, 0.5, 6],
        ['jev-1.13', 0.042, 0, 0],
        ['jev-1.13-free', 0, 0, 0],
        ['kimi-k2.7-code', 0.95, 0.19, 4],
        ['kimi-k3', 3, 0.3, 15],
        ['ling-3.0-flash-fin-free', 0, 0, 0],
        ['longcat-2.5-preview-free', 0, 0, 0],
        ['mimo-v2.6-flash-free', 0, 0, 0],
        ['minimax-m3', 0.3, 0.06, 1.2],
        ['muse-spark-1.2', 1.25, 0.15, 4.25],
        ['muse-spark-1.3', 1.25, 0.15, 4.25],
        ['muse-spark-1.3-contributor-free', 0, 0, 0],
        ['nemotron-3-ultra-free', 0, 0, 0],
        ['nemotron-3.5-lightning-free', 0, 0, 0],
        ['qwen3.7-max', 2.5, 0.5, 7.5],
        ['qwen3.7-plus', 0.4, 0.04, 1.6],
        ['qwen3.8-flash', 0.15, 0.016, 0.47],
        ['qwen3.8-max', 2, 0.25, 6],
        ['space-bunny-free', 0, 0, 0]
    ])('loads %s with its exact configured prices', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(Object.hasOwn(prices, model)).toBe(true);
        expect(prices[model]).toEqual({ input, cached, output });
    });

    test('covers every published priced model and mode across the complete public catalog', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(new Set(sourceModels.map((model) => model.provider)).size).toBe(336);
        expect(sourceModels).toHaveLength(12161);
        expect(priceCandidates.size).toBe(4639);
        expect(refreshedTokenPrices).toHaveLength(4375);
        expect(historicalTokenPrices).toHaveLength(1378);
        expect(unpricedModelIds).toHaveLength(793);
        expect(Object.keys(previousTokenPriceProviders)).toEqual(previousTokenPrices.map(([id]) => id));
        const november18Ids = Object.keys(november18TokenPriceProviders);
        const december4Ids = Object.keys(december4TokenPriceProviders);
        const december8Ids = Object.keys(december8TokenPriceProviders);
        const december14Ids = Object.keys(december14TokenPriceProviders);
        const december21Ids = Object.keys(december21TokenPriceProviders);
        const december22Ids = Object.keys(december22TokenPriceProviders);
        const priorIds = [
            ...preRefreshTokenPriceIds, ...november3TokenPriceAdditions.map(([id]) => id), ...november18Ids,
            ...december4Ids, ...december8Ids, ...december14Ids, ...december21Ids, ...december22Ids
        ];
        expect(preRefreshTokenPriceIds).toHaveLength(3957);
        expect(november3TokenPriceAdditions).toHaveLength(75);
        expect(november18Ids).toHaveLength(428);
        expect(december4Ids).toHaveLength(679);
        expect(december8Ids).toHaveLength(104);
        expect(december14Ids).toHaveLength(102);
        expect(december21Ids).toHaveLength(308);
        expect(december22Ids).toHaveLength(57);
        const priorSet = new Set(priorIds);
        expect(priorSet.size).toBe(5710);
        expect(priorIds.filter((id) => !Object.hasOwn(prices, id))).toEqual([]);
        expect(Object.keys(prices).filter((id) => !priorSet.has(id))).toHaveLength(43);
        expect(Object.keys(prices)).toHaveLength(5753);
        const explicitIds = new Set(sourceModels.map(({ provider, id }) => `${provider}/${id}`));
        expect(explicitIds.size).toBe(sourceModels.length);
        const uncovered: string[] = [];
        for (const { provider, id, cost, modes } of sourceModels) {
            const variants = Object.entries(modes ?? {})
                .map(([mode, override]) => [`${id}-${mode}`, { ...cost, ...override }] as const)
                .filter(([variant]) => !explicitIds.has(`${provider}/${variant}`));
            for (const [runtimeId, rates] of [[id, cost] as const, ...variants]) {
                if (rates.input !== undefined && rates.output !== undefined && !Object.hasOwn(prices, runtimeId)) {
                    uncovered.push(runtimeId);
                }
            }
        }
        expect(uncovered).toEqual([]);
        expect(Object.keys(prices)).toEqual([
            ...refreshedTokenPrices.map(([id]) => id),
            ...historicalTokenPrices.map(([id]) => id)
        ].sort());
        for (const [model, input, cached, output] of refreshedTokenPrices) {
            expect({ model, price: prices[model] }).toEqual({ model, price: { input, cached, output } });
        }
    });

    test('refreshes the pinned Zen provider even when a reseller retains its old tuple', () => {
        const reseller = { provider: 'reseller', direct: false, rates: [1, 0.1, 2] as [number, number, number] };
        const zen = { provider: 'opencode', direct: false, rates: [2, 0.2, 4] as [number, number, number] };

        expect(selectPriceCandidate([reseller, zen], 'opencode')).toEqual(zen);
        expect(selectPriceCandidate([reseller], 'opencode')).toBeUndefined();
        expect(selectPriceCandidate([reseller, zen])).toEqual(zen);
    });

    test.each([9, 2])('prefers the explicit ID over a same-provider mode charging %d in either source order', (modeInput) => {
        const base = {
            provider: 'openai', id: 'example', cost: { input: 1, cache_read: 0.1, output: 2 },
            modes: { fast: { input: modeInput, cache_read: 0.2, output: 4 } }
        };
        const explicit = { provider: 'openai', id: 'example-fast', cost: { input: 2, cache_read: 0.2, output: 4 } };
        const reseller = { ...base, provider: 'opencode', modes: { fast: { input: 8, output: 16 } } };
        for (const models of [[base, explicit, reseller], [reseller, explicit, base]]) {
            const { candidatesById } = collectPriceCandidates(models);
            const candidates = candidatesById.get(explicit.id) ?? [];

            expect(candidates.filter(({ provider }) => provider === 'openai')).toEqual([
                { provider: 'openai', direct: true, rates: [2, 0.2, 4] }
            ]);
            expect(selectPriceCandidate(candidates, 'openai')?.rates).toEqual([2, 0.2, 4]);
            expect(selectPriceCandidate(candidates)?.rates).toEqual([8, 0.1, 16]);
        }
    });

    test('does not price an unpriced explicit model with the same-provider mode rate', () => {
        const { candidatesById, sourceIds } = collectPriceCandidates([
            { provider: 'vendor', id: 'example', cost: { input: 1, output: 2 }, modes: { fast: null } },
            { provider: 'vendor', id: 'example-fast', cost: {} }
        ]);

        expect(sourceIds.has('example-fast')).toBe(true);
        expect(candidatesById.has('example-fast')).toBe(false);
    });

    test('ignores V2 character billing while keeping token rates from a separate provider', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const id = 'text-multilingual-embedding-002';

        expect(sourceModels.find((model) => model.provider === 'google-vertex' && model.id === id)?.cost).toEqual({ output: 0 });
        expect(priceCandidates.get(id)?.map(({ provider }) => provider)).toEqual(['concentrate']);
        expect(prices[id]).toEqual({ input: 0.025, cached: 0, output: 0 });
    });

    test('recognizes Amazon Bedrock as the direct provider for the amazon publisher namespace', () => {
        const bedrock = priceCandidates.get('amazon.nova-pro-v1:0')?.find((candidate) => candidate.provider === 'amazon-bedrock');

        expect(bedrock?.direct).toBe(true);
        expect(selectPriceCandidate([
            { provider: 'aaa-reseller', direct: false, rates: [0, 0, 0] },
            bedrock!
        ])).toEqual(bedrock);
    });

    test.each([
        ['mistral-nemo', 0.15, 0, 0.15],
        ['open-mistral-nemo', 0.15, 0, 0.15],
        ['claude-3-7-sonnet-20250219', 3, 0.3, 15],
        ['claude-opus-4-20250514', 15, 1.5, 75],
        ['claude-sonnet-4-20250514', 3, 0.3, 15],
        ['gpt-5.2-chat-latest', 1.75, 0.175, 14],
        ['gpt-5.3-chat-latest', 1.75, 0.175, 14],
        ['mistral-large-4', 0.7, 0.07, 2.1],
        ['amazon.nova-pro-v1:0', 0.8, 0.2, 3.2],
        ['deepseek-chat', 0.29, 0.29, 1.16],
        ['meta-llama/llama-3.3-70b-instruct', 0.59, 0.295, 0.79],
        ['qwen/qwen3-32b', 0.15, 0, 0.6],
        ['grok-4-1-fast-reasoning', 0.2, 0, 0.5],
        ['gpt-6.1-sol-ultrafast', 12, 0.6, 60],
        ['claude-opus-4.8-fast', 10, 1, 50],
        ['ministral-3b-latest', 0.1, 0.01, 0.1],
        ['ministral-8b-latest', 0.15, 0.015, 0.15],
        ['o4-mini-flex', 0.55, 0.1375, 2.2]
    ])('loads cross-provider additions and changed published rates for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['gpt-6.1-terra', 1, 0.05, 5],
        ['gpt-6.1-terra-fast', 2, 0.1, 10],
        ['gpt-6.1-terra-pro', 1, 0.05, 5],
        ['openai/gpt-6.1-terra-fast', 2, 0.1, 10],
        ['arcee-ai/trinity-large-thinking', 0.25, 0.125, 0.9],
        ['minimax/minimax-m3.1-flash', 0.15, 0.015, 0.6],
        ['openai/gpt-terra-latest', 1, 0.05, 5],
        ['openai/o1-pro', 150, 0, 600]
    ])('loads October 27 additions and changed prices for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['pulse-alpha-free', 0, 0, 0],
        ['mistral-large-4-0-8', 0.7, 0.07, 2.1],
        ['mistralai/mistral-large-4-0', 0.7, 0.07, 2.1],
        ['mistral/mistral-large-4@eu', 0.748, 0.077, 2.299]
    ])('loads November 3 additions and changed prices for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['claude-sonnet-5-5', 2, 0.1, 10],
        ['mistral-large-latest', 0.7, 0.07, 2.1],
        ['gpt-6.2-astra', 8, 0.4, 40],
        ['gpt-6.2-astra-fast', 16, 0.8, 80],
        ['gpt-6.2-astra-ultrafast', 8, 0.4, 40],
        ['gpt-6.2-astra-pro', 8, 0.4, 40],
        ['gpt-6.2-sol', 2, 0.1, 10],
        ['gpt-6.2-sol-fast', 4, 0.2, 20],
        ['gpt-6.2-sol-ultrafast', 2, 0.1, 10],
        ['gpt-6.2-sol-pro', 2, 0.1, 10],
        ['superbot-fast', 1, 0.05, 5],
        ['superbot-fast-fast', 2, 0.1, 10]
    ])('loads November 18 catalog prices for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['seaglass-alpha-free', 0, 0, 0],
        ['zai-glm-5-4', 1.4, 0.18, 4.4],
        ['gpt-6.2-astra-healthcare-fast', 16, 0.8, 80],
        ['accounts/fireworks/routers/deepseek-v4p1-flash-1017-us-priority', 0.5625, 0.01125, 2.25],
        ['gemini-4-neon', 3, 0.15, 15],
        ['gemini-4-argon', 4, 0.2, 20],
        ['deepseek-v4.1-flash', 0.12, 0.0024, 0.48],
        ['voxtral-small-latest', 0.1, 0.01, 0.3]
    ])('loads December 4 additions and changed rates for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['jev-1.14', 0.042, 0, 0],
        ['@cf/moondream/moondream3.1-9B-A2B', 0.3, 0, 1],
        ['@cf/baai/bge-m3', 0.0118, 0, 0],
        ['gemini-4-live', 0.75, 0, 4.5],
        ['gpt-image-2.6-flare', 5, 1.25, 10]
    ])('loads representable token rates beyond the default public catalog for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['tinsel-alpha-free', 0, 0, 0],
        ['subq-savant-1.4-free', 0, 0, 0],
        ['amazon-ergo-1.0', 1.1, 0.033, 3.3],
        ['accounts/fireworks/routers/glm-5p3-flash-us-priority', 0.28125, 0.05625, 0.9375],
        ['qwen4-35b-a3b', 0.06, 0.003, 0.36],
        ['subq-snap-1.3', 0.04, 0, 0],
        ['databricks-gemini-nano-banana-2-1', 1.875, 0.1875, 9.375]
    ])('loads December 8 catalog additions for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['gpt-6.3-astra', 8, 0.4, 40],
        ['gpt-6.3-astra-fast', 16, 0.8, 80],
        ['gpt-6.3-astra-healthcare', 8, 0.4, 40],
        ['gpt-6.3-astra-healthcare-fast', 16, 0.8, 80],
        ['gpt-6-luna-healthcare', 0.1, 0.01, 0.5],
        ['gpt-6-luna-healthcare-fast', 0.2, 0.02, 1],
        ['gpt-6.1-terra-healthcare', 1, 0.05, 5],
        ['gpt-6.1-terra-healthcare-fast', 2, 0.1, 10],
        ['flint-v1.1-free', 0, 0, 0],
        ['muse-ember-1.1-free', 0, 0, 0],
        ['gemini-transcribe-1', 1.25, 0, 7.5],
        ['qwen-embed-text', 0.02, 0, 0],
        ['databricks-deepseek-v4-1-flash-1017-fast', 0.6, 0.014, 2.4],
        ['openai/gpt-5.6-sol', 5, 0.5, 30]
    ])('loads December 14 additions and changed rates for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['mistral-5-flash', 0.21, 0.025, 0.6],
        ['mistral-5-nano', 0.105, 0.0125, 0.3],
        ['gemini-helium', 1.5, 0.075, 7.5],
        ['gemini-2.5-pro', 1.5, 0.15, 7.5],
        ['accounts/fireworks/models/ember-1', 3, 0.3, 15],
        ['accounts/fireworks/models/ember-1-priority', 3.75, 0.375, 18.75],
        ['system.ai.gpt-6-3-astra-fast', 16, 0.8, 80],
        ['text-embedding-005', 0.025, 0, 0],
        ['text-multilingual-embedding-002', 0.025, 0, 0]
    ])('loads December 21 additions and changed rates for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['claude-opus-5-6', 4, 0.2, 20],
        ['claude-sonnet-5-6', 2, 0.1, 10],
        ['claude-opus-5-6@default-fast', 8, 0.4, 40],
        ['codestral-embed-2505', 0.15, 0.015, 0],
        ['gemini-robotics-er-2-preview', 2, 0.2, 10],
        ['openai/gpt-5.5', 5, 0.5, 30],
        ['glm-5-2', 1.4, 0, 4.4]
    ])('loads December 22 additions and changed rates for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['Motif-Technologies/Motif-3', 0.3, 0.06, 1.2],
        ['arrow-2.5-telos', 6, 0.6, 30],
        ['global.anthropic.claude-opus-5-6', 4, 0.2, 20],
        ['kimi-k3.2-flash', 0.3, 0.006, 1.2],
        ['@cf/daily-co/phonellm-mini-alpha-2', 0.06, 0, 0.24],
        ['MiniMax/MiniMax-M3', 0.62574, 0.125148, 2.502961],
        ['infer/grok-4.7:low-cost', 0.48, 0.12, 1.42]
    ])('loads December 23 additions and changed rates for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test('cross-checks refreshed V1 models without importing OAuth zeros', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(opencodeLegacyModelPrices.captured).toBe('2026-12-23');
        expect(opencodeLegacyModelPrices.records).toBe(86);
        expect(opencodeLegacyModelPrices.models).toHaveLength(opencodeLegacyModelPrices.records);
        expect(new Set(opencodeLegacyModelPrices.models.map((model) => `${model.provider}/${model.id}`)).size).toBe(opencodeLegacyModelPrices.records);
        expect(opencodeLegacyModelPrices.models.filter(({ provider }) => provider === 'openai')).toHaveLength(57);
        expect(opencodeLegacyModelPrices.models.filter(({ provider }) => provider === 'mistral')).toHaveLength(19);
        expect(opencodeLegacyModelPrices.models.filter(({ provider }) => provider === 'opencode')).toHaveLength(10);
        expect(opencodeLegacyModelPrices.models.filter(({ id, modelID }) => id !== modelID)).toHaveLength(36);
        for (const model of opencodeLegacyModelPrices.models) {
            const published = publishedLocalCost(model);
            expect(published).toEqual(expect.objectContaining({ input: expect.any(Number), output: expect.any(Number) }));
            if (model.provider === 'openai') {
                expect(model.cost).toEqual({ input: 0, cache_read: 0, output: 0 });
            } else {
                expect(model.cost).toEqual({ cache_read: 0, ...published });
            }
            expect(Object.hasOwn(prices, model.id)).toBe(true);
        }
        expect(prices['gpt-5.6-sol-flex']).toEqual({ input: 2.5, cached: 0.25, output: 15 });
    });

    test('cross-checks local V2 chat rates without treating empty OAuth costs as free', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(opencodeModelPrices.captured).toBe('2026-12-23');
        expect(opencodeModelPrices.records).toBe(50);
        expect(opencodeModelPrices.models).toHaveLength(opencodeModelPrices.records);
        expect(new Set(opencodeModelPrices.models.map((model) => `${model.provider}/${model.id}`)).size).toBe(opencodeModelPrices.records);
        expect(opencodeModelPrices.models.filter(({ provider }) => provider === 'openai')).toHaveLength(22);
        expect(opencodeModelPrices.models.filter(({ provider }) => provider === 'mistral')).toHaveLength(18);
        expect(opencodeModelPrices.models.filter(({ provider }) => provider === 'opencode')).toHaveLength(10);
        const variants = opencodeModelPrices.models.filter((model) => model.id !== model.modelID);
        expect(variants).toHaveLength(13);
        expect(variants.map((model) => model.id)).toEqual(expect.arrayContaining([
            'gpt-6-astra-fast', 'gpt-6-astra-ultrafast',
            'gpt-6.1-sol-fast', 'gpt-6.1-sol-ultrafast', 'gpt-6.1-terra-fast',
            'gpt-6.2-astra-fast', 'gpt-6.2-sol-fast', 'gpt-6.3-astra-fast'
        ]));
        for (const model of opencodeModelPrices.models) {
            const published = publishedLocalCost(model);
            expect(published).toEqual(expect.objectContaining({ input: expect.any(Number), output: expect.any(Number) }));
            if (model.provider === 'openai') {
                expect(model.cost).toEqual([]);
            } else {
                expect(model.cost).toEqual([{ cache_read: 0, ...published }]);
            }
            const selected = selectPriceCandidate(priceCandidates.get(model.id) ?? [], pinnedTokenPriceProviders[model.id]);
            expect(selected).toBeDefined();
            const [input, cached, output] = selected!.rates;
            expect(prices[model.id]).toEqual({ input, cached, output });
        }
        expect(prices['gpt-6.1-sol']).toEqual({ input: 2, cached: 0.1, output: 10 });
        expect(prices['gpt-6.2-sol-fast']).toEqual({ input: 4, cached: 0.2, output: 20 });
    });

    test('pins every traceable previous selection without inventing providers for the eight unknown historical IDs', () => {
        expect(Object.keys(preRefreshTokenPriceProviders)).toHaveLength(3650);
        expect(Object.keys(pinnedTokenPriceProviders)).toHaveLength(5702);
        expect(Object.keys(preRefreshTokenPriceProviders).some((id) => Object.hasOwn(previousTokenPriceProviders, id))).toBe(false);
        const unknownProviders = preRefreshTokenPriceIds.filter((id) => !Object.hasOwn(pinnedTokenPriceProviders, id));
        expect(unknownProviders).toEqual([
            'Nemotron-3-Nano-Omni-30B-TEE', 'Qwen/Qwen3-235B-A22B-Thinking-2507-TEE',
            'Qwen/Qwen3-32B-TEE', 'aisingapore/Gemma-SEA-LION-v4-27B-IT',
            'aisingapore/Qwen-SEA-LION-v4-32B-IT', 'longcat-2.5-preview',
            'qwen/qwen3-max-2026-01-23', 'unsloth/Mistral-Nemo-Instruct-2407-TEE'
        ]);
        const historicalIds = new Set(historicalTokenPrices.map(([id]) => id));
        expect(unknownProviders.every((id) => historicalIds.has(id))).toBe(true);
        for (const [id, provider] of Object.entries(pinnedTokenPriceProviders)) {
            const selected = selectPriceCandidate(priceCandidates.get(id) ?? [], provider);
            if (selected) expect(selected.provider).toBe(provider);
            else expect(historicalIds.has(id)).toBe(true);
        }
    });

    test('updates and retains November 3 additions using their previously selected providers', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        for (const [id, provider] of november3TokenPriceAdditions) {
            expect(pinnedTokenPriceProviders[id]).toBe(provider);
        }
        expect(pinnedTokenPriceProviders['deepseek-v4-pro-fast']).toBe('wally');
        expect(prices['deepseek-v4-pro-fast']).toEqual({ input: 1.68, cached: 0.14, output: 3.38 });
        expect(pinnedTokenPriceProviders['cloudflare/deepseek-v4-flash']).toBe('llmgateway-providers');
        expect(prices['cloudflare/deepseek-v4-flash']).toEqual({ input: 0.44, cached: 0.014, output: 1.32 });
    });

    test.each([
        ['openai/o3-mini-high', 'kilo', 1.1, 0.55, 4.4],
        ['openai/o1-pro', 'edenai', 150, 0, 600],
        ['apertus-70b', 'cortecs', 1.393, 0, 2.228],
        ['deepseek-ai/deepseek-v4.1-flash-1017', 'munito', 0.27, 0.0054, 1],
        ['deepseek-v4-1-flash', 'empiriolabs', 0.3, 0.3, 1.2],
        ['doubao-1.5-pro-32k', 'nano-gpt', 0.1343, 0.06715, 0.3349],
        ['novita/deepseek-v3.2', 'llmgateway-providers', 0.269, 0.1345, 0.4],
        ['novita/minimax-m2.1', 'llmgateway-providers', 0.3, 0.03, 1.2],
        ['qwen3-235b-a22b-thinking-2507', 'llmgateway', 0.3, 0, 3],
        ['qwen3.8-flash-next', 'cortecs', 0.201, 0.05, 0.5]
    ])('keeps %s at its prior %s source rather than switching provider', async (model, provider, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(pinnedTokenPriceProviders[model]).toBe(provider);
        expect(prices[model]).toEqual({ input, cached, output });
    });

    test.each([
        ['amazon/qwen.qwen3-coder-next', 'edenai', 0.78, 0, 1.86],
        ['deepseek/deepseek-v3.2', 'kilo', 0.62, 0.13, 1.85],
        ['deepseek/deepseek-v4.1-flash-1017:thinking', 'nano-gpt', 0.1, 0.0042, 0.6]
    ])('still refreshes %s rates at the same prior %s provider', async (model, provider, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(preRefreshTokenPriceProviders[model]).toBe(provider);
        expect(prices[model]).toEqual({ input, cached, output });
    });

    test('retains all historical prices without switching to available reseller rates', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        for (const [model, input, cached, output] of historicalTokenPrices) {
            expect({ model, price: prices[model] }).toEqual({ model, price: { input, cached, output } });
        }

        expect(november18TokenPriceProviders['tencent/Hy4']).toBe('chutes');
        expect(priceCandidates.get('tencent/Hy4')?.some(({ provider }) => provider === 'chutes')).toBe(false);
        expect(selectPriceCandidate(priceCandidates.get('tencent/Hy4') ?? [])?.rates).toEqual([0.834, 0.042, 2.501]);
        expect(prices['tencent/Hy4']).toEqual({ input: 0.525, cached: 0.025, output: 1.5625 });
    });

    test('updates November 18 additions from their pinned lane', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(november18TokenPriceProviders['openai/gpt-6.2-astra-fast']).toBe('kilo');
        expect(prices['openai/gpt-6.2-astra-fast']).toEqual({ input: 16, cached: 0.8, output: 80 });
        expect(november18TokenPriceProviders['gemini-4-carbon']).toBe('opencode');
        expect(prices['gemini-4-carbon']).toEqual({ input: 4, cached: 0.2, output: 20 });
    });

    test('keeps December 4 provider choices even when another provider would rank higher', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const alibabaCandidates = priceCandidates.get('alibaba/qwen4-35b-a3b') ?? [];

        expect(december4TokenPriceProviders['alibaba/qwen4-35b-a3b']).toBe('vercel');
        expect(selectPriceCandidate(alibabaCandidates)).toMatchObject({ provider: 'aixy', rates: [0.06, 0.003, 0.36] });
        expect(selectPriceCandidate(alibabaCandidates, pinnedTokenPriceProviders['alibaba/qwen4-35b-a3b'])?.provider).toBe('vercel');
        expect(prices['alibaba/qwen4-35b-a3b']).toEqual({ input: 0.06, cached: 0.003, output: 0.36 });

        expect(december4TokenPriceProviders['stepfun/step-5']).toBe('kilo');
        expect(selectPriceCandidate(priceCandidates.get('stepfun/step-5') ?? [])).toMatchObject({
            provider: 'alibaba-cn', rates: [1.047805, 0.104781, 2.99373]
        });
        expect(prices['stepfun/step-5']).toEqual({ input: 1, cached: 0.1, output: 2.7 });

        expect(december4TokenPriceProviders['qwen/qwen4-35b-a3b']).toBe('kilo');
        expect(priceCandidates.get('qwen/qwen4-35b-a3b')).toContainEqual(
            expect.objectContaining({ provider: 'openrouter', rates: [0.02, 0, 0.15] })
        );
        expect(prices['qwen/qwen4-35b-a3b']).toEqual({ input: 0.06, cached: 0.003, output: 0.36 });
    });

    test('uses available December 8 pins, including a reappearing Qwen alias', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const ergo = 'amazon/ergo-1.0:tee';
        const qwen = 'heabsy/qwen4-35b-a3b-unc-fast';

        expect(december8TokenPriceProviders[ergo]).toBe('kilo');
        expect(priceCandidates.get(ergo)).toContainEqual(
            expect.objectContaining({ provider: 'openrouter', rates: [0.85, 0.028475, 2.65] })
        );
        expect(selectPriceCandidate(priceCandidates.get(ergo) ?? [], pinnedTokenPriceProviders[ergo])?.provider).toBe('kilo');
        expect(prices[ergo]).toEqual({ input: 0.85, cached: 0.028475, output: 2.65 });

        expect(december8TokenPriceProviders[qwen]).toBe('nano-gpt');
        expect(priceCandidates.get(qwen)).toContainEqual(
            expect.objectContaining({ provider: 'nano-gpt', rates: [0.181, 0.0181, 1.0952] })
        );
        expect(historicalTokenPrices.some(([id]) => id === qwen)).toBe(false);
        expect(prices[qwen]).toEqual({ input: 0.181, cached: 0.0181, output: 1.0952 });
    });

    test('keeps December 14 provider choices when Zen starts listing the same ID or a pinned rate changes', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const muse = 'muse-ember-1.1';
        const deepseek = 'consensusprotocol/deepseek-v4.1-flash-latest';
        const museCandidates = priceCandidates.get(muse) ?? [];

        expect(december14TokenPriceProviders[muse]).toBe('meta');
        expect(selectPriceCandidate(museCandidates)?.provider).toBe('opencode');
        expect(selectPriceCandidate(museCandidates, pinnedTokenPriceProviders[muse])?.provider).toBe('meta');
        expect(prices[muse]).toEqual({ input: 0.07, cached: 0.002, output: 0.35 });

        expect(december14TokenPriceProviders[deepseek]).toBe('llmgateway-providers');
        expect(prices[deepseek]).toEqual({ input: 0.1, cached: 0.01, output: 0.7 });
    });

    test('retains December 14 rates when a pinned source disappears', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const corvex = 'corvex-ai/deepseek-v4.1-flash-latest';
        const motif = 'motif-technologies/motif-3';
        const motifCandidates = priceCandidates.get(motif) ?? [];

        expect(december14TokenPriceProviders[corvex]).toBe('llmgateway-providers');
        expect(priceCandidates.has(corvex)).toBe(false);
        expect(prices[corvex]).toEqual({ input: 0.1425, cached: 0.00285, output: 0.57 });

        expect(pinnedTokenPriceProviders[motif]).toBe('aiand');
        expect(selectPriceCandidate(motifCandidates, 'aiand')).toBeUndefined();
        expect(selectPriceCandidate(motifCandidates)).toMatchObject({ provider: 'kilo', rates: [0.3, 0.06, 1.2] });
        expect(prices[motif]).toEqual({ input: 0.5, cached: 0.2, output: 2 });
    });

    test('retains the December 8 rate when the pinned GPT-5 provider stops listing that ID', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const model = 'openai/gpt-5';
        const candidates = priceCandidates.get(model) ?? [];

        expect(pinnedTokenPriceProviders[model]).toBe('aimlapi');
        expect(selectPriceCandidate(candidates, 'aimlapi')).toBeUndefined();
        expect(candidates).toContainEqual(expect.objectContaining({ provider: 'ofox', rates: [1.0625, 0.1105, 8.5] }));
        expect(prices[model]).toEqual({ input: 1.25, cached: 0.125, output: 10 });
    });

    test('keeps December 21 provider choices even when another provider now ranks higher', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const model = 'juice/juice-1';
        const candidates = priceCandidates.get(model) ?? [];

        expect(december21TokenPriceProviders[model]).toBe('openrouter');
        expect(selectPriceCandidate(candidates)).toMatchObject({ provider: 'kilo', rates: [4, 0, 22] });
        expect(selectPriceCandidate(candidates, pinnedTokenPriceProviders[model])?.provider).toBe('openrouter');
        expect(prices[model]).toEqual({ input: 3.2, cached: 0, output: 17.6 });
    });

    test('retains a December 21 rate when its source disappears despite an available reseller', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const model = 'google/gemini-2.5-pro-preview';
        const candidates = priceCandidates.get(model) ?? [];

        expect(pinnedTokenPriceProviders[model]).toBe('kilo');
        expect(selectPriceCandidate(candidates, 'kilo')).toBeUndefined();
        expect(selectPriceCandidate(candidates)?.provider).toBe('openrouter');
        expect(historicalTokenPrices).toContainEqual([model, 1.25, 0.125, 10]);
        expect(prices[model]).toEqual({ input: 1.25, cached: 0.125, output: 10 });
    });

    test('keeps the December 22 Claude provider even when another reseller ranks higher at the same price', () => {
        const model = 'anthropic/claude-opus-5-6';
        const candidates = priceCandidates.get(model) ?? [];

        expect(december22TokenPriceProviders[model]).toBe('llmgateway-providers');
        expect(selectPriceCandidate(candidates)).toMatchObject({ provider: 'crossmodel', rates: [4, 0.2, 20] });
        expect(selectPriceCandidate(candidates, pinnedTokenPriceProviders[model])).toMatchObject({
            provider: 'llmgateway-providers', rates: [4, 0.2, 20]
        });
    });

    test('retains the December 22 Cloudflare LoRA rate after that exact ID disappears', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const model = '@cf/mistral/mistral-7b-instruct-v0.2-lora';

        expect(december22TokenPriceProviders[model]).toBe('cloudflare-workers-ai');
        expect(priceCandidates.has(model)).toBe(false);
        expect(historicalTokenPrices).toContainEqual([model, 0, 0, 0.0001]);
        expect(prices[model]).toEqual({ input: 0, cached: 0, output: 0.0001 });
    });

    test('retains the December 4 runtime rates when pinned sources disappear', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const mixtral = 'mistralai/mixtral-8x22b-instruct';
        const mixtralCandidates = priceCandidates.get(mixtral) ?? [];
        const inkling = 'OpenUncensored/Inkling-2-Mini-Uncensored-TEE';

        expect(pinnedTokenPriceProviders[mixtral]).toBe('aimlapi');
        expect(selectPriceCandidate(mixtralCandidates, 'aimlapi')).toBeUndefined();
        expect(mixtralCandidates).toEqual([]);
        expect(prices[mixtral]).toEqual({ input: 2.116, cached: 0.2116, output: 6.348 });

        expect(december4TokenPriceProviders[inkling]).toBe('chutes');
        expect(priceCandidates.has(inkling)).toBe(false);
        expect(prices[inkling]).toEqual({ input: 0.1, cached: 0.01, output: 0.4 });
    });

    test('uses the published price when a pinned lane reappears in the complete catalog', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const model = 'gpt-realtime-2.1';

        expect(pinnedTokenPriceProviders[model]).toBe('openai');
        expect(priceCandidates.get(model)).toContainEqual({ provider: 'openai', direct: true, rates: [4, 0.4, 24] });
        expect(historicalTokenPrices.some(([id]) => id === model)).toBe(false);
        expect(prices[model]).toEqual({ input: 4, cached: 0.4, output: 24 });
    });

    test('uses the pinned Kilo price when a previously retained free alias reappears', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const model = 'particle-ai/particle-1:free';

        expect(pinnedTokenPriceProviders[model]).toBe('kilo');
        expect(selectPriceCandidate(priceCandidates.get(model) ?? [], 'kilo')?.rates).toEqual([0, 0, 0]);
        expect(historicalTokenPrices.some(([id]) => id === model)).toBe(false);
        expect(prices[model]).toEqual({ input: 0, cached: 0, output: 0 });
    });

    test.each([
        ['gpt-5', 1.07, 0.107, 8.5],
        ['gpt-5.1', 1.07, 0.107, 8.5],
        ['gpt-5.4-pro', 30, 0, 180],
        ['gpt-5.5-pro', 30, 0, 180],
        ['gpt-5.6-terra', 2, 0.2, 12],
        ['gemini-3.6-flash', 0.75, 0.075, 3.75],
        ['gemini-3.7-flash', 0.75, 0.075, 3.75],
        ['gemini-3.8-flash', 0.75, 0.075, 3.75],
        ['glm-5', 1, 0.2, 3.2],
        ['minimax-m2.5', 0.3, 0.06, 1.2],
        ['muse-spark-1.2', 1.25, 0.15, 4.25],
        ['muse-spark-1.3', 1.25, 0.15, 4.25]
    ])('preserves the existing published provider choice for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        expect(prices[model]).toEqual({ input, cached, output });
    });

    test('distinguishes explicit free prices from missing source prices and unknown models', async () => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();

        for (const model of ['exo-free', 'fledge-alpha-free', 'ling-3.1-flash-free', 'seaglass-alpha-free', 'tidepool-alpha-free']) {
            expect(Object.hasOwn(prices, model)).toBe(true);
            expect(prices[model]).toEqual({ input: 0, cached: 0, output: 0 });
        }
        expect(unpricedModelIds).toEqual(expect.arrayContaining([
            'voxtral-mini-latest', 'voxtral-mini-tts-latest', 'voxtral-mini-tts-3-0',
            'grok-imagine-image-2.0', 'grok-imagine-video-1.5', 'grok-imagine-video-1.5-lite',
            'tts-1', 'tts-1-hd',
            'happywan', 'qwen-audio-3.1-tts-next',
            'mistralai/codestral-embed-2505', 'bytedance/seedance-2.6'
        ]));
        for (const model of [...unpricedModelIds, 'unknown-model']) {
            expect(Object.hasOwn(prices, model)).toBe(false);
        }
    });

    test('does not define duplicate model IDs in the raw price config', async () => {
        const file = path.join(__dirname, '../src/adapter/out/tokenPrices.json');
        const source = ts.parseJsonText(file, await fs.readFile(file, 'utf8'));
        const root = source.statements[0];
        if (!ts.isExpressionStatement(root) || !ts.isObjectLiteralExpression(root.expression)) {
            throw new Error('Expected a JSON object of model prices');
        }

        const models = root.expression.properties.map((property) => {
            if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name)) {
                throw new Error('Expected a quoted model ID');
            }
            return property.name.text;
        });

        expect(new Set(models).size).toBe(models.length);
    });

    test.each([
        ['gpt-6-luna', 0.61, 0.01],
        ['gpt-6-sol', 12.2, 0.2],
        ['gpt-6.1-sol', 12.1, 0.1],
        ['grok-4.5', 8.3, 0.3],
        ['grok-4.6', 8.5, 0.5],
        ['grok-4.7', 8.5, 0.5]
    ])('calculates %s costs from configured prices', async (model, combinedCost, cachedCost) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const measurement = { date: '2026-05-26', agent: 'opencode', model, inputTokens: 1_000_000, cachedTokens: 1_000_000, outputTokens: 1_000_000 };

        const report = createTokenUsageReport('daily', [measurement], undefined, prices);
        const cachedOnlyReport = createTokenUsageReport('daily', [{ ...measurement, inputTokens: 0, outputTokens: 0 }], undefined, prices);

        expect(report.entries[0].cost).toBeCloseTo(combinedCost);
        expect(cachedOnlyReport.entries[0].cost).toBeCloseTo(cachedCost);
    });

    test.each([
        ['gpt-6-luna', 0.1, 0.01, 0.5],
        ['gpt-5.6-sol', 4, 0.4, 20],
        ['gpt-6.1-sol-fast', 4, 0.2, 20],
        ['gpt-6.1-sol-pro', 2, 0.1, 10],
        ['gpt-6.2-astra-fast', 16, 0.8, 80],
        ['gpt-6.2-sol', 2, 0.1, 10],
        ['gpt-6.3-astra-fast', 16, 0.8, 80],
        ['gpt-6.3-astra-healthcare', 8, 0.4, 40],
        ['gpt-5.6-sol-flex', 2.5, 0.25, 15],
        ['gemini-3.8-flash', 0.75, 0.075, 3.75],
        ['gpt-6-astra-ultrafast', 60, 6, 300],
        ['gpt-5-flex', 0.625, 0.0625, 5],
        ['mistral-large-4', 0.7, 0.07, 2.1],
        ['zai-glm-5-4', 1.4, 0.18, 4.4],
        ['gemini-4-live', 0.75, 0, 4.5],
        ['mistral-small-latest', 0.15, 0.015, 0.6],
        ['mistral-medium-latest', 1.5, 0.15, 7.5],
        ['codestral-latest', 0.3, 0.03, 0.9],
        ['hy3', 0.14, 0.035, 0.58],
        ['mimo-v2.6-pro', 0.435, 0.003625, 0.87],
        ['amazon-ergo-1.0', 1.1, 0.033, 3.3],
        ['databricks-deepseek-v4-1-flash-1017-fast', 0.6, 0.014, 2.4],
        ['openai/gpt-5.6-sol', 5, 0.5, 30],
        ['qwen/qwen4-35b-a3b', 0.06, 0.003, 0.36],
        ['muse-ember-1.1-free', 0, 0, 0],
        ['exo-free', 0, 0, 0],
        ['voxtral-mini-latest', 0, 0, 0],
        ['unknown-model', 0, 0, 0]
    ])('charges input, cache-read and output independently for %s', async (model, input, cached, output) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const measurement = { date: '2026-10-07', agent: 'opencode', model, inputTokens: 0, cachedTokens: 0, outputTokens: 0 };

        for (const [tokens, expected] of [
            [{ inputTokens: 1_000_000 }, input],
            [{ cachedTokens: 1_000_000 }, cached],
            [{ outputTokens: 1_000_000 }, output]
        ] as const) {
            const report = createTokenUsageReport('daily', [{ ...measurement, ...tokens }], undefined, prices);

            expect(report.entries[0].cost).toBeCloseTo(expected, 8);
            expect(report.total.cost).toBeCloseTo(expected, 8);
        }
    });

    test.each(['gpt-6.1-sol', 'gpt-6.2-sol'])('uses premium and inherited mode prices for %s', async (base) => {
        const prices = await new TokenPriceConfigAdapter().loadTokenPrices();
        const measurements = [base, `${base}-fast`, `${base}-pro`].map((model) => ({
            date: '2026-10-07', agent: 'opencode', model, inputTokens: 1_000_000, cachedTokens: 1_000_000, outputTokens: 1_000_000
        }));

        const report = createTokenUsageReport('daily', measurements, undefined, prices);

        expect(report.entries.map((entry) => ({ model: entry.model, cost: entry.cost }))).toEqual([
            { model: base, cost: 12.1 },
            { model: `${base}-fast`, cost: 24.2 },
            { model: `${base}-pro`, cost: 12.1 }
        ]);
        expect(report.total.cost).toBeCloseTo(48.4);
    });
});

describe('opencode token usage adapter', () => {
    test.each(['session', 'session_v2'] as const)('loads token usage from the opencode sqlite %s table', async (table) => {
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => createOpencodeFixtureDatabase(table));
        const range = {
            start: new Date(2026, 5, 2, 0, 0, 0, 0),
            endExclusive: new Date(2026, 5, 3, 0, 0, 0, 0)
        };

        const measurements = await adapter.loadTokenUsage(range);
        const report = createTokenUsageReport('today', measurements, range);

        expect(measurements.every((measurement) => measurement.inputTokens + measurement.outputTokens + measurement.cachedTokens > 0)).toBe(true);
        expect(report.entries).toEqual([
            {
                date: '2026-06-02',
                agent: 'opencode',
                model: 'gpt-5.5',
                inputTokens: 25,
                outputTokens: 3,
                cachedTokens: 3,
                totalTokens: 31,
                cost: 0
            }
        ]);
    });

    test.each(['session', 'session_v2'] as const)('loads the complete opencode sqlite %s history without a time range', async (table) => {
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => createOpencodeFixtureDatabase(table));

        const measurements = await adapter.loadTokenUsage();
        const report = createTokenUsageReport('daily', measurements);

        expect(report.entries).toEqual([
            {
                date: '2026-06-01',
                agent: 'opencode',
                model: 'plain-model',
                inputTokens: 101,
                outputTokens: 10,
                cachedTokens: 1,
                totalTokens: 112,
                cost: 0
            },
            {
                date: '2026-06-02',
                agent: 'opencode',
                model: 'gpt-5.5',
                inputTokens: 25,
                outputTokens: 3,
                cachedTokens: 3,
                totalTokens: 31,
                cost: 0
            }
        ]);
    });

    test('merges distinct session IDs chronologically and prefers V2 for migrated IDs', async () => {
        const database = createOpencodeTables({
            session: [
                createOpencodeFixtureRow({ id: 'migrated', day: 1, model: 'stale-model', inputTokens: 999, outputTokens: 999, cacheReadTokens: 999, cacheWriteTokens: 999 }),
                createOpencodeFixtureRow({ id: 'legacy-only', day: 2, model: 'shared-model', inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 })
            ],
            session_v2: [
                createOpencodeFixtureRow({ id: 'migrated', day: 3, model: JSON.stringify({ id: 'new-model', providerID: 'openai' }), inputTokens: 20, outputTokens: 5, cacheReadTokens: 6, cacheWriteTokens: 7 }),
                createOpencodeFixtureRow({ id: 'v2-only', day: 1, model: 'shared-model', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 }),
                { ...createOpencodeFixtureRow({ id: 'another-v2', day: 2, model: 'shared-model', inputTokens: 30, outputTokens: 8, cacheReadTokens: 9, cacheWriteTokens: 10 }), timeCreated: new Date(2026, 5, 2, 13).getTime() }
            ]
        });
        const close = jest.spyOn(database, 'close');
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => database);

        expect(await adapter.loadTokenUsage()).toEqual([
            { date: '2026-06-01', agent: 'opencode', model: 'shared-model', inputTokens: 5, outputTokens: 2, cachedTokens: 3 },
            { date: '2026-06-02', agent: 'opencode', model: 'shared-model', inputTokens: 14, outputTokens: 2, cachedTokens: 3 },
            { date: '2026-06-02', agent: 'opencode', model: 'shared-model', inputTokens: 40, outputTokens: 8, cachedTokens: 9 },
            { date: '2026-06-03', agent: 'opencode', model: 'new-model', inputTokens: 27, outputTokens: 5, cachedTokens: 6 }
        ]);
        expect(close).toHaveBeenCalledTimes(1);
    });

    test('uses inclusive start and exclusive end for both tables', async () => {
        const range = {
            start: new Date(2026, 5, 2),
            endExclusive: new Date(2026, 5, 3)
        };
        const row = createOpencodeFixtureRow({ day: 2, model: 'boundary-model', inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
        const database = createOpencodeTables({
            session: [
                { ...row, id: 'legacy-start', timeCreated: range.start.getTime() },
                { ...row, id: 'legacy-end', timeCreated: range.endExclusive.getTime() }
            ],
            session_v2: [
                { ...row, id: 'v2-before', timeCreated: range.start.getTime() - 1 },
                { ...row, id: 'v2-start', timeCreated: range.start.getTime() },
                { ...row, id: 'v2-end', timeCreated: range.endExclusive.getTime() }
            ]
        });
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => database);

        expect(await adapter.loadTokenUsage(range)).toEqual([
            { date: '2026-06-02', agent: 'opencode', model: 'boundary-model', inputTokens: 1, outputTokens: 0, cachedTokens: 0 },
            { date: '2026-06-02', agent: 'opencode', model: 'boundary-model', inputTokens: 1, outputTokens: 0, cachedTokens: 0 }
        ]);
    });

    test.each([
        { name: 'out of range', day: 3, model: 'new-model', inputTokens: 10 },
        { name: 'null model', day: 2, model: null, inputTokens: 10 },
        { name: 'empty model', day: 2, model: '', inputTokens: 10 },
        { name: 'whitespace model', day: 2, model: '  ', inputTokens: 10 },
        { name: 'zero usage', day: 2, model: 'new-model', inputTokens: 0 }
    ])('does not resurrect legacy usage when the V2 duplicate has $name', async ({ day, model, inputTokens }) => {
        const database = createOpencodeTables({
            session: [createOpencodeFixtureRow({ id: 'migrated', day: 2, model: 'stale-model', inputTokens: 999, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })],
            session_v2: [createOpencodeFixtureRow({ id: 'migrated', day, model, inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })]
        });
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => database);

        expect(await adapter.loadTokenUsage({ start: new Date(2026, 5, 2), endExclusive: new Date(2026, 5, 3) })).toEqual([]);
    });

    test.each([
        { name: 'legacy only', tables: { session: [] } },
        { name: 'V2 only', tables: { session_v2: [] } },
        { name: 'both', tables: { session: [], session_v2: [] } }
    ])('returns no usage for empty recognized tables: $name', async ({ tables }) => {
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => createOpencodeTables(tables));

        expect(await adapter.loadTokenUsage()).toEqual([]);
    });

    test('retains legacy usage when the V2 table is empty', async () => {
        const database = createOpencodeTables({
            session: [createOpencodeFixtureRow({ id: 'legacy-only', day: 2, model: 'plain-model', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 })],
            session_v2: []
        });
        const adapter = new OpencodeTokenUsageAdapter(':memory:', () => database);

        expect(await adapter.loadTokenUsage()).toEqual([
            { date: '2026-06-02', agent: 'opencode', model: 'plain-model', inputTokens: 5, outputTokens: 2, cachedTokens: 3 }
        ]);
    });

    test.each(['missing tables', 'invalid session schema'])('wraps database errors and closes the handle for %s', async (scenario) => {
        const database = new DatabaseSync(':memory:');
        if (scenario === 'invalid session schema') {
            database.exec('CREATE TABLE session (id TEXT PRIMARY KEY)');
        }
        const close = jest.spyOn(database, 'close');
        const openDatabase = jest.fn(() => database);
        const adapter = new OpencodeTokenUsageAdapter('/fixtures/opencode.db', openDatabase);

        const result = adapter.loadTokenUsage();
        await expect(result).rejects.toThrow(/Failed to read opencode usage database at \/fixtures\/opencode\.db: .+/);
        if (scenario === 'missing tables') {
            await expect(result).rejects.toThrow(/session.*session_v2/);
        }
        expect(openDatabase).toHaveBeenCalledWith('/fixtures/opencode.db');
        expect(close).toHaveBeenCalledTimes(1);
    });
});

describe('vibe token usage adapter', () => {
    test.each([0, 1.5])('combines recorded legacy cost %s with estimated unified cost after Vibe alias normalization', async (cost) => {
        await withTempDirectory(async (root) => {
            await createVibeSession(root, 'legacy', {
                start_time: new Date(2026, 5, 2, 12).toISOString(),
                config: { active_model: 'mistral-large-4-0' },
                stats: {
                    session_prompt_tokens: 2_000_000, session_cached_tokens: 1_000_000,
                    session_completion_tokens: 1_000_000, session_cost: cost
                }
            });
            await createUnifiedVibeSession(root, 'session-a', 'mistral-large-4-0-3', unifiedVibeSession(3_000_000, 1_000_000, 1_000_000));
            const measurements = await new VibeTokenUsageAdapter(root).loadTokenUsage();
            const base = {
                date: '2026-06-02', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 1_000_000, cachedTokens: 1_000_000, outputTokens: 1_000_000
            };
            expect(measurements).toEqual([{ ...base, cost }, base]);

            const report = createTokenUsageReport('daily', measurements, undefined, {
                'mistral-large-4': { input: 1, cached: 2, output: 3 }
            });

            expect(report.entries).toEqual([{
                ...base, inputTokens: 2_000_000, cachedTokens: 2_000_000, outputTokens: 2_000_000,
                totalTokens: 6_000_000, cost: cost + 6
            }]);
            expect(report.total.cost).toBe(cost + 6);
        });
    });

    test.each(['mistral-large-4', 'mistral-large-4-0', 'mistral-large-4-0-3', 'mistral-large-4-0-8', 'mistral-large-4.1', 'mistral-large-4.1.2', { id: ' mistral-large-4-0-3 ' }])(
        'normalizes unified runtime model %j before reporting usage', async (model) => {
            await withTempDirectory(async (root) => {
                const directory = await createUnifiedVibeSession(root, 'session-a', model, {}, { store_format_minor: 10 });
                await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify({
                    session_id: 'session-a', config: { active_model: 'conflicting-sidecar-model' }
                }));

                expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                    date: '2026-06-02', agent: 'vibe', model: 'mistral-large-4',
                    inputTokens: 60, cachedTokens: 40, outputTokens: 20
                }]);
            });
        }
    );

    test.each([
        { name: 'config string', metadata: { config: { active_model: ' mistral-large-4.1 ' }, model: 'ignored-root-model' } },
        { name: 'root object ID', metadata: { active_model: { id: ' mistral-large-4-0-8 ' }, config: { active_model: ' ' } } },
        { name: 'stats string', metadata: { stats: { model_name: 'mistral-large-4-0-3' } } }
    ])('normalizes legacy $name and preserves recorded costs', async ({ metadata }) => {
        await withTempDirectory(async (root) => {
            for (const cost of [0, 1.5]) {
                await createVibeSession(root, `session-${cost}`, {
                    ...metadata,
                    start_time: new Date(2026, 5, 2, 12).toISOString(),
                    stats: {
                        ...metadata.stats, session_prompt_tokens: 100, session_cached_tokens: 40,
                        session_completion_tokens: 20, session_cost: cost
                    }
                });
            }

            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([0, 1.5].map((cost) => ({
                date: '2026-06-02', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 60, cachedTokens: 40, outputTokens: 20, cost
            })));
        });
    });

    test.each(['unknown', 'glm-5-3', 'mistral-large-3-0', 'mistral-medium-4-0', 'mistral-large-40', 'mistral-large-41', 'mistral-large-4-latest', 'mistral-large-4-0-3:free', 'mistral/mistral-large-4-0', 'mistral-large-4@eu', 'mistral-large-4.', 'mistral-large-4--1', 'mistral-large-4.1beta', 'MISTRAL-LARGE-4-0'])(
        'leaves unrelated or nonnumeric Vibe model %s unchanged', async (model) => {
            await withTempDirectory(async (root) => {
                await createUnifiedVibeSession(root, 'session-a', model);

                expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                    date: '2026-06-02', agent: 'vibe', model,
                    inputTokens: 60, cachedTokens: 40, outputTokens: 20
                }]);
            });
        }
    );

    test('normalizes a unified sidecar object model ID before the conflicting model_name', async () => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', null, {}, { store_format_minor: 10 });
            await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify({
                session_id: 'session-a', config: { active_model: { id: ' mistral-large-4.1 ' }, model_name: 'ignored-model' }
            }));

            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                date: '2026-06-02', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 60, cachedTokens: 40, outputTokens: 20
            }]);
        });
    });

    test('falls back to the unified sidecar model alias for null runtime metadata without importing sidecar usage', async () => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', null, {
                ...unifiedVibeSession(172_312, 128_000, 2_466),
                createdAt: new Date(2026, 10, 9, 12).getTime()
            }, { store_format_minor: 10 });
            await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify({
                session_id: 'session-a',
                config: { active_model: 'mistral-large-4-0-3', model_name: 'mistral-large-4-0' },
                start_time: new Date(2026, 10, 8, 12).toISOString(),
                stats: { session_prompt_tokens: 999, session_completion_tokens: 999, session_cost: 999 }
            }));
            const range = { start: new Date(2026, 10, 9), endExclusive: new Date(2026, 10, 10) };
            const adapter = new VibeTokenUsageAdapter(root);
            const measurements = await adapter.loadTokenUsage(range);

            expect(measurements).toEqual([{
                date: '2026-11-09', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 41_846, cachedTokens: 128_000, outputTokens: 2_466
            }]);
            const report = createTokenUsageReport('daily', measurements, range, await new TokenPriceConfigAdapter().loadTokenPrices());
            expect(report.entries).toEqual([{
                date: '2026-11-09', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 41_846, cachedTokens: 128_000, outputTokens: 2_466,
                totalTokens: 172_312, cost: 0.0434308
            }]);
            expect(await adapter.loadTokenUsage({ start: new Date(2026, 10, 8), endExclusive: new Date(2026, 10, 9) })).toEqual([]);
        });
    });

    test.each([undefined, null, ' '])('uses unified sidecar model_name when active_model is %s', async (activeModel) => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', null, {}, { store_format_minor: 10 });
            await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify({
                session_id: 'session-a', config: { active_model: activeModel, model_name: 'mistral-large-4-0' }
            }));

            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                date: '2026-06-02', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 60, cachedTokens: 40, outputTokens: 20
            }]);
        });
    });

    test('keeps a known runtime model instead of a conflicting unified sidecar model', async () => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', 'glm-5-3', {}, { store_format_minor: 10 });
            await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify({
                session_id: 'session-a', config: { active_model: 'mistral-large-4-0-3' }
            }));

            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                date: '2026-06-02', agent: 'vibe', model: 'glm-5-3',
                inputTokens: 60, cachedTokens: 40, outputTokens: 20
            }]);
        });
    });

    test.each([
        { name: 'malformed JSON', raw: '{' },
        { name: 'null sidecar', raw: 'null' },
        { name: 'array sidecar', raw: '[]' },
        { name: 'primitive sidecar', raw: '"model"' },
        { name: 'missing config', raw: '{}' },
        { name: 'null config', raw: '{"config":null}' },
        { name: 'array config', raw: '{"config":[]}' },
        { name: 'primitive config', raw: '{"config":"model"}' },
        { name: 'mismatched identity', raw: JSON.stringify({ session_id: 'another-session', config: { active_model: 'wrong-model' } }) }
    ])('preserves unknown unified usage for an unusable sidecar: $name', async ({ raw }) => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', null, {}, { store_format_minor: 10 });
            await fs.writeFile(path.join(directory, 'meta.json'), raw);

            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                date: '2026-06-02', agent: 'vibe', model: 'unknown',
                inputTokens: 60, cachedTokens: 40, outputTokens: 20
            }]);
        });
    });

    test('rejects a symlinked unified sidecar rather than reading outside the store', async () => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', null, {}, { store_format_minor: 10 });
            const outside = path.join(root, 'outside.json');
            await fs.writeFile(outside, JSON.stringify({ config: { active_model: 'outside-model' } }));
            await fs.symlink(outside, path.join(directory, 'meta.json'));

            await expect(new VibeTokenUsageAdapter(root).loadTokenUsage()).rejects.toThrow('linked unified store file');
        });
    });

    test('surfaces unified sidecar I/O errors instead of treating them as missing metadata', async () => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', null, {}, { store_format_minor: 10 });
            await fs.mkdir(path.join(directory, 'meta.json'));

            await expect(new VibeTokenUsageAdapter(root).loadTokenUsage()).rejects.toThrow(/Failed to read vibe usage sessions.*EISDIR/);
        });
    });

    test.each([8, 9, 10].flatMap((minor) => ['projection_advanced', 'projection_delta'].map((type) => ({ minor, type }))))(
        'loads only the selected unified generation and cumulative $type replacements at minor $minor', async ({ minor, type }) => {
            await withTempDirectory(async (root) => {
                const directory = await createUnifiedVibeSession(root, 'session-a', 'mistral-medium-3.5', { tokenUsage: null }, { store_format_minor: minor });
                await fs.mkdir(path.join(directory, 'generations', '0000000000000002'));
                await fs.writeFile(path.join(directory, 'generations', '0000000000000002', 'projection.json'), '{"ignored":true}');
                await fs.writeFile(path.join(directory, 'journal', '0000000000000000.jsonl'), 'old invalid journal');
                const session = unifiedVibeSession(178_162, 139_104, 9_620);
                const payload = type === 'projection_advanced'
                    ? { watermark: 2, snapshot: { session } }
                    : { watermark: 2, delta: [{ op: 'set_envelope', state: { session } }] };
                const initialSession = unifiedVibeSession(1_000, 100, 20);
                const initialPayload = type === 'projection_advanced'
                    ? { watermark: 1, snapshot: { session: initialSession } }
                    : { watermark: 1, delta: [{ op: 'set_envelope', state: { session: initialSession } }] };
                const records = [
                    { sequence: 11, type: 'core_input', payload: {} },
                    { sequence: 12, type, payload: initialPayload },
                    { sequence: 13, type, payload },
                    { sequence: 14, type, payload }
                ].map((record) => JSON.stringify({ recovery_journal_record_version: 1, ...record }));
                await fs.writeFile(path.join(directory, 'journal', '0000000000000011.jsonl'), records.join('\n') + '\n{"sequence":15');

                expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                    date: '2026-06-02', agent: 'vibe', model: 'mistral-medium-3.5',
                    inputTokens: 29_438, cachedTokens: 139_104, outputTokens: 9_620
                }]);
            });
        }
    );

    test.each([9, 10])('replays interleaved relocations and projections with the latest model and cumulative usage at minor %s', async (minor) => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', 'old-model', { tokenUsage: null }, { store_format_minor: minor });
            await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify({
                session_id: 'session-a', config: { active_model: 'conflicting-sidecar-model' }
            }));
            const records = [
                { type: 'projection_delta', payload: { watermark: 1, delta: [{ op: 'set_envelope', state: { session: unifiedVibeSession(1_000, 100, 20) } }] } },
                { type: 'session_relocated', payload: { metadata: { active_model: 'intermediate-model' }, plugin_lock: {}, watermark: 2, delta: [{ op: 'set_envelope', state: { session: unifiedVibeSession(2_000, 200, 40) } }] } },
                { type: 'projection_advanced', payload: { watermark: 3, snapshot: { session: unifiedVibeSession(3_000, 300, 60) } } },
                { type: 'session_relocated', payload: { metadata: { active_model: { id: 'mistral-large-4.1' } }, plugin_lock: {}, watermark: 4, delta: [{ op: 'set_envelope', state: { session: unifiedVibeSession(178_162, 139_104, 9_620) } }] } }
            ].map((record, index) => JSON.stringify({ recovery_journal_record_version: 1, sequence: 11 + index, ...record }));
            await fs.writeFile(path.join(directory, 'journal', '0000000000000011.jsonl'), records.join('\n') + '\n');

            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([{
                date: '2026-06-02', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 29_438, cachedTokens: 139_104, outputTokens: 9_620
            }]);
        });
    });

    test.each([
        { metadata: { active_model: 'relocated-model' }, model: 'relocated-model' },
        { metadata: {}, model: 'unknown' },
        { metadata: { active_model: ' ' }, model: 'unknown' }
    ])('replaces relocation metadata with $metadata while preserving snapshot usage and watermark for an empty delta', async ({ metadata, model }) => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', 'old-model', {}, { store_format_minor: 10 });
            const journalPath = path.join(directory, 'journal', '0000000000000011.jsonl');
            const relocation = JSON.stringify({
                recovery_journal_record_version: 1, sequence: 11, type: 'session_relocated',
                payload: { metadata, plugin_lock: {}, watermark: 5, delta: [] }
            });
            await fs.writeFile(journalPath, relocation + '\n');
            const expected = [{ date: '2026-06-02', agent: 'vibe', model, inputTokens: 60, cachedTokens: 40, outputTokens: 20 }];
            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual(expected);

            await fs.appendFile(journalPath, JSON.stringify({
                recovery_journal_record_version: 1, sequence: 12, type: 'projection_delta',
                payload: { watermark: 1, delta: [{ op: 'set_envelope', state: { session: unifiedVibeSession() } }] }
            }) + '\n');
            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual(expected);
        });
    });

    test.each(['metadata', 'delta', 'watermark'])('rejects malformed relocation %s rather than reporting misleading usage', async (fault) => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a', 'old-model', {}, { store_format_minor: 10 });
            const records = [
                { type: 'projection_advanced', payload: { watermark: 2, snapshot: { session: unifiedVibeSession() } } },
                { type: 'session_relocated', payload: {
                    metadata: fault === 'metadata' ? null : { active_model: 'relocated-model' }, plugin_lock: {},
                    watermark: fault === 'watermark' ? 1 : 3, delta: fault === 'delta' ? {} : []
                } }
            ].map((record, index) => JSON.stringify({ recovery_journal_record_version: 1, sequence: 11 + index, ...record }));
            await fs.writeFile(path.join(directory, 'journal', '0000000000000011.jsonl'), records.join('\n') + '\n');

            await expect(new VibeTokenUsageAdapter(root).loadTokenUsage()).rejects.toThrow('Failed to read vibe usage sessions');
        });
    });

    test('rejects symlinked generation files rather than reading outside the store', async () => {
        await withTempDirectory(async (root) => {
            const directory = await createUnifiedVibeSession(root, 'session-a');
            const generation = path.join(directory, 'generations', '0000000000000001');
            await fs.rename(generation, path.join(root, 'outside'));
            await fs.symlink(path.join(root, 'outside'), generation);
            await expect(new VibeTokenUsageAdapter(root).loadTokenUsage()).rejects.toThrow('linked unified store file');
        });
    });

    test('ignores sessions without cumulative usage and partially published sessions', async () => {
        await withTempDirectory(async (root) => {
            await fs.mkdir(path.join(root, 'unified', 'not-published'), { recursive: true });
            await createUnifiedVibeSession(root, 'session-a', '', { tokenUsage: null });
            expect(await new VibeTokenUsageAdapter(root).loadTokenUsage()).toEqual([]);
        });
    });

    test.each([undefined, 1, 8, 9, 10])('uses the snapshot, unknown model and session start date at minor %s without stored cost or context usage', async (minor) => {
        await withTempDirectory(async (root) => {
            await createUnifiedVibeSession(root, 'session-a', '', {}, { store_format_minor: minor });
            const adapter = new VibeTokenUsageAdapter(root);
            expect(await adapter.loadTokenUsage()).toEqual([{
                date: '2026-06-02', agent: 'vibe', model: 'unknown', inputTokens: 60, cachedTokens: 40, outputTokens: 20
            }]);
            expect(await adapter.loadTokenUsage({ start: new Date(2026, 5, 3), endExclusive: new Date(2026, 5, 4) })).toEqual([]);
        });
    });

    test.each([0, -1, 1.5, '10', Number.MAX_SAFE_INTEGER + 1, 11])('rejects unsupported unified store minor %s', async (minor) => {
        await withTempDirectory(async (root) => {
            await createUnifiedVibeSession(root, 'session-a', 'mistral-medium-3.5', {}, { store_format_minor: minor });

            await expect(new VibeTokenUsageAdapter(root).loadTokenUsage()).rejects.toThrow('unsupported unified store format');
        });
    });

    test.each(['format', 'major', 'identity', 'reference', 'sequence', 'json', 'digest'])(
        'rejects malformed unified %s rather than reporting misleading usage', async (fault) => {
            await withTempDirectory(async (root) => {
                const directory = await createUnifiedVibeSession(root, 'session-a');
                const currentPath = path.join(directory, 'CURRENT');
                const current = JSON.parse(await fs.readFile(currentPath, 'utf8'));
                if (fault === 'format') current.store_format = 'unsupported';
                if (fault === 'major') current.store_format = 'mistral.vibe.unified-session-store/v2';
                if (fault === 'identity') current.session_id = 'another-session';
                if (fault === 'reference') current.generation = '../../outside';
                if (fault === 'digest') current.manifest_sha256 = '0'.repeat(64);
                await fs.writeFile(currentPath, fault === 'json' ? '{' : JSON.stringify(current));
                if (fault === 'sequence') {
                    await fs.writeFile(path.join(directory, 'journal', '0000000000000011.jsonl'), JSON.stringify({
                        recovery_journal_record_version: 1, sequence: 12, type: 'projection_delta', payload: { delta: [] }
                    }) + '\n');
                }
                await expect(new VibeTokenUsageAdapter(root).loadTokenUsage()).rejects.toThrow('Failed to read vibe usage sessions');
            });
        }
    );

    test('supports legacy cached usage alongside unified sessions without recursing subagents', async () => {
        await withTempDirectory(async (root) => {
            await createUnifiedVibeSession(root, 'session-a');
            await createVibeSession(root, 'legacy', {
                start_time: new Date(2026, 5, 2, 12).toISOString(),
                stats: { session_prompt_tokens: 100, session_cached_tokens: 40, session_completion_tokens: 20 }
            });
            await fs.mkdir(path.join(root, 'legacy', 'subagents'));
            await createVibeSession(path.join(root, 'legacy', 'subagents'), 'ignored', { stats: { prompt_tokens: 999 } });
            const usage = await new VibeTokenUsageAdapter(root).loadTokenUsage();
            expect(usage).toHaveLength(2);
            expect(usage.find((entry) => entry.model === 'unknown')).toEqual({
                date: '2026-06-02', agent: 'vibe', model: 'unknown', inputTokens: 60, cachedTokens: 40, outputTokens: 20
            });
        });
    });

    test('loads token usage from vibe session metadata', async () => {
        await withTempDirectory(async (sessionDir) => {
            await createVibeSession(sessionDir, 'session_20260602_120000_a', {
                start_time: new Date(2026, 5, 2, 12, 0, 0, 0).toISOString(),
                config: {
                    active_model: 'mistral-medium-3.5'
                },
                stats: {
                    session_prompt_tokens: 100,
                    session_completion_tokens: 20,
                    session_total_llm_tokens: 120,
                    session_cost: 1.5
                }
            });
            await createVibeSession(sessionDir, 'session_20260602_130000_b', {
                start_time: new Date(2026, 5, 2, 13, 0, 0, 0).toISOString(),
                config: {
                    active_model: 'mistral-medium-3.5'
                },
                stats: {
                    session_prompt_tokens: 50,
                    session_completion_tokens: 10,
                    session_total_llm_tokens: 60,
                    session_cost: 2.5
                }
            });
            await createVibeSession(sessionDir, 'session_20260601_120000_c', {
                start_time: new Date(2026, 5, 1, 12, 0, 0, 0).toISOString(),
                stats: {
                    session_prompt_tokens: 999,
                    session_completion_tokens: 999,
                    session_total_llm_tokens: 1_998,
                    session_cost: 999
                }
            });

            const adapter = new VibeTokenUsageAdapter(sessionDir);
            const range = {
                start: new Date(2026, 5, 2, 0, 0, 0, 0),
                endExclusive: new Date(2026, 5, 3, 0, 0, 0, 0)
            };

            const measurements = await adapter.loadTokenUsage(range);
            const report = createTokenUsageReport('today', measurements, range);

            expect(report.entries).toEqual([
                {
                    date: '2026-06-02',
                    agent: 'vibe',
                    model: 'mistral-medium-3.5',
                    inputTokens: 150,
                    outputTokens: 30,
                    cachedTokens: 0,
                    totalTokens: 180,
                    cost: 4
                }
            ]);
        });
    });
});

describe('codex token usage adapter', () => {
    test('loads token usage from current and archived codex transcripts', async () => {
        await withTempDirectory(async (codexHomeDir) => {
            await createCodexTranscript(codexHomeDir, ['sessions', '2026', '06', '02', 'session-a.jsonl'], [
                createCodexSessionMeta('session-a', '2026-06-02T08:00:00.000Z'),
                createCodexTurnContext('2026-06-02T08:00:01.000Z', 'gpt-5.5'),
                createCodexTokenCount('2026-06-02T08:01:00.000Z', { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 }),
                createCodexTokenCount('2026-06-02T08:02:00.000Z', { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 }),
                createCodexTokenCount('2026-06-02T08:03:00.000Z', { inputTokens: 160, cachedInputTokens: 70, outputTokens: 25 })
            ]);
            await createCodexTranscript(codexHomeDir, ['archived_sessions', '2026', '06', '01', 'session-b.jsonl'], [
                createCodexSessionMeta('session-b', '2026-06-01T08:00:00.000Z'),
                createCodexTurnContext('2026-06-01T08:00:01.000Z', 'gpt-5.3-codex-spark'),
                createCodexTokenCount('2026-06-01T08:01:00.000Z', { inputTokens: 50, cachedInputTokens: 10, outputTokens: 5 })
            ]);
            await createCodexTranscript(codexHomeDir, ['archived_sessions', '2026', '06', '02', 'session-a.jsonl'], [
                createCodexSessionMeta('session-a', '2026-06-02T08:00:00.000Z'),
                createCodexTurnContext('2026-06-02T08:00:01.000Z', 'gpt-5.5'),
                createCodexTokenCount('2026-06-02T08:01:00.000Z', { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 })
            ]);
            const adapter = new CodexTokenUsageAdapter(codexHomeDir);

            const measurements = await adapter.loadTokenUsage();
            const report = createTokenUsageReport('daily', measurements);

            expect(report.entries).toEqual([
                {
                    date: '2026-06-01',
                    agent: 'codex',
                    model: 'gpt-5.3-codex-spark',
                    inputTokens: 40,
                    outputTokens: 5,
                    cachedTokens: 10,
                    totalTokens: 55,
                    cost: 0
                },
                {
                    date: '2026-06-02',
                    agent: 'codex',
                    model: 'gpt-5.5',
                    inputTokens: 90,
                    outputTokens: 25,
                    cachedTokens: 70,
                    totalTokens: 185,
                    cost: 0
                }
            ]);
        });
    });

    test('filters codex usage by timestamp while preserving cumulative deltas', async () => {
        await withTempDirectory(async (codexHomeDir) => {
            await createCodexTranscript(codexHomeDir, ['sessions', '2026', '06', '02', 'session-a.jsonl'], [
                createCodexTurnContext('2026-06-01T23:59:00.000Z', 'gpt-5.5'),
                createCodexTokenCount('2026-06-01T23:59:30.000Z', { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 }),
                createCodexTokenCount('2026-06-02T00:01:00.000Z', { inputTokens: 160, cachedInputTokens: 70, outputTokens: 25 })
            ]);
            const adapter = new CodexTokenUsageAdapter(codexHomeDir);
            const range = {
                start: new Date('2026-06-02T00:00:00.000Z'),
                endExclusive: new Date('2026-06-03T00:00:00.000Z')
            };

            const measurements = await adapter.loadTokenUsage(range);
            const report = createTokenUsageReport('today', measurements, range);

            expect(report.entries).toEqual([
                {
                    date: '2026-06-02',
                    agent: 'codex',
                    model: 'gpt-5.5',
                    inputTokens: 30,
                    outputTokens: 15,
                    cachedTokens: 30,
                    totalTokens: 75,
                    cost: 0
                }
            ]);
        });
    });
});

describe('junie token usage adapter', () => {
    test('loads token usage from junie session events', async () => {
        await withTempDirectory(async (sessionsDir) => {
            await createJunieSession(sessionsDir, 'session-260602-080000-aaaa', [
                createJunieUsageEvent(new Date(2026, 5, 2, 8, 0, 0, 0).getTime(), {
                    model: 'gpt-5.5',
                    cost: 1.5,
                    inputTokens: 100,
                    cacheInputTokens: 40,
                    cacheCreateTokens: 10,
                    outputTokens: 5
                }),
                createJunieStatusEvent(new Date(2026, 5, 2, 8, 1, 0, 0).getTime()),
                createJunieUsageEvent(new Date(2026, 5, 2, 8, 5, 0, 0).getTime(), {
                    model: 'gpt-5.5',
                    cost: 0.5,
                    inputTokens: 50,
                    cacheInputTokens: 0,
                    cacheCreateTokens: 0,
                    outputTokens: 3
                }),
                createJunieUsageEvent(new Date(2026, 5, 2, 8, 9, 0, 0).getTime(), {
                    model: 'gpt-5.5',
                    cost: 0,
                    inputTokens: 0,
                    cacheInputTokens: 0,
                    cacheCreateTokens: 0,
                    outputTokens: 0
                })
            ]);
            await createJunieSession(sessionsDir, 'session-260601-090000-bbbb', [
                createJunieUsageEvent(new Date(2026, 5, 1, 9, 0, 0, 0).getTime(), {
                    model: 'claude-opus-4-8',
                    cost: 3.25,
                    inputTokens: 2,
                    cacheInputTokens: 1_000,
                    cacheCreateTokens: 500,
                    outputTokens: 20
                })
            ]);

            const adapter = new JunieTokenUsageAdapter(sessionsDir);

            const measurements = await adapter.loadTokenUsage();
            const report = createTokenUsageReport('daily', measurements);

            expect(report.entries).toEqual([
                {
                    date: '2026-06-01',
                    agent: 'junie',
                    model: 'claude-opus-4-8',
                    inputTokens: 502,
                    outputTokens: 20,
                    cachedTokens: 1_000,
                    totalTokens: 1_522,
                    cost: 3.25
                },
                {
                    date: '2026-06-02',
                    agent: 'junie',
                    model: 'gpt-5.5',
                    inputTokens: 160,
                    outputTokens: 8,
                    cachedTokens: 40,
                    totalTokens: 208,
                    cost: 2
                }
            ]);
        });
    });

    test('filters junie usage by event timestamp', async () => {
        await withTempDirectory(async (sessionsDir) => {
            await createJunieSession(sessionsDir, 'session-260602-000000-cccc', [
                createJunieUsageEvent(new Date(2026, 5, 1, 23, 59, 0, 0).getTime(), {
                    model: 'gpt-5.5',
                    cost: 99,
                    inputTokens: 999,
                    cacheInputTokens: 999,
                    cacheCreateTokens: 999,
                    outputTokens: 999
                }),
                createJunieUsageEvent(new Date(2026, 5, 2, 0, 1, 0, 0).getTime(), {
                    model: 'gpt-5.5',
                    cost: 0.75,
                    inputTokens: 80,
                    cacheInputTokens: 20,
                    cacheCreateTokens: 5,
                    outputTokens: 7
                })
            ]);
            const adapter = new JunieTokenUsageAdapter(sessionsDir);
            const range = {
                start: new Date(2026, 5, 2, 0, 0, 0, 0),
                endExclusive: new Date(2026, 5, 3, 0, 0, 0, 0)
            };

            const measurements = await adapter.loadTokenUsage(range);
            const report = createTokenUsageReport('today', measurements, range);

            expect(report.entries).toEqual([
                {
                    date: '2026-06-02',
                    agent: 'junie',
                    model: 'gpt-5.5',
                    inputTokens: 85,
                    outputTokens: 7,
                    cachedTokens: 20,
                    totalTokens: 112,
                    cost: 0.75
                }
            ]);
        });
    });
});

describe('coding agent token usage adapter', () => {
    test('activates only handlers whose usage path exists', async () => {
        const activeLoader = new FakeTokenUsageLoader([
            { date: '2026-06-02', agent: 'opencode', model: 'gpt-5.5', inputTokens: 1, outputTokens: 2, cachedTokens: 3 }
        ]);
        const inactiveLoader = new FakeTokenUsageLoader([
            { date: '2026-06-02', agent: 'vibe', model: 'unknown', inputTokens: 999, outputTokens: 999, cachedTokens: 0 }
        ]);
        const activeHandler = new FakeCodingAgentUsageHandler('opencode', '/active/opencode.db', activeLoader);
        const inactiveHandler = new FakeCodingAgentUsageHandler('vibe', '/missing/vibe', inactiveLoader);
        const range = {
            start: new Date(2026, 5, 2, 0, 0, 0, 0),
            endExclusive: new Date(2026, 5, 3, 0, 0, 0, 0)
        };
        const adapter = new CodingAgentTokenUsageAdapter([
            activeHandler,
            inactiveHandler
        ], (usagePath) => usagePath === '/active/opencode.db');

        const measurements = await adapter.loadTokenUsage(range);

        expect(activeHandler.activated).toBe(true);
        expect(inactiveHandler.activated).toBe(false);
        expect(activeLoader.loadedRange).toBe(range);
        expect(inactiveLoader.loadedRange).toBeUndefined();
        expect(measurements).toEqual([
            { date: '2026-06-02', agent: 'opencode', model: 'gpt-5.5', inputTokens: 1, outputTokens: 2, cachedTokens: 3 }
        ]);
    });
});

describe('token usage cli', () => {
    test('combines Vibe adapter Large 4 aliases in raw JSON using canonical prices', async () => {
        await withTempDirectory(async (root) => {
            for (const [index, model] of ['mistral-large-4-0', 'mistral-large-4-0-3'].entries()) {
                const id = `session-${index}`;
                await createUnifiedVibeSession(root, id, model, {
                    id, createdAt: new Date(2026, 9, 26, 12).getTime(),
                    tokenUsage: { inputTokens: 1_000_000, outputTokens: 0, totalTokens: 1_000_000, cachedInputTokens: 0 }
                });
            }
            const output: string[] = [];
            const program = createTokenUsageCli({
                now: () => new Date(2026, 9, 26, 12),
                writeLine: (line) => output.push(line),
                loadTokenUsageOutPort: new VibeTokenUsageAdapter(root),
                loadTokenPricesOutPort: new FakeTokenPricesLoader({
                    'mistral-large-4': { input: 1, cached: 0, output: 0 },
                    'mistral-large-4-0': { input: 2, cached: 0, output: 0 }
                })
            });

            await program.parseAsync(['today', '--raw'], { from: 'user' });

            const report = JSON.parse(output[0]) as TokenUsageReport;
            expect(report.entries).toEqual([{
                date: '2026-10-26', agent: 'vibe', model: 'mistral-large-4',
                inputTokens: 2_000_000, outputTokens: 0, cachedTokens: 0, totalTokens: 2_000_000, cost: 2
            }]);
            expect(report.total.cost).toBe(2);
        });
    });

    test.each(['gpt-5.5', 'mistral-large-4-0'])('prints raw non-Vibe token usage as json without changing model %s', async (model) => {
        const output: string[] = [];
        const loader = new FakeTokenUsageLoader([
            { date: '2026-05-26', agent: 'opencode', model, inputTokens: 10, outputTokens: 2, cachedTokens: 3 }
        ]);
        const program = createTokenUsageCli({
            now: () => new Date(2026, 4, 26, 12, 0, 0, 0),
            writeLine: (line) => output.push(line),
            loadTokenUsageOutPort: loader,
            loadTokenPricesOutPort: new FakeTokenPricesLoader({})
        });

        await program.parseAsync(['today', '--raw'], { from: 'user' });

        const report = JSON.parse(output[0]) as TokenUsageReport;
        expect(report.period).toBe('today');
        expect(report.startDate).toBe('2026-05-26');
        expect(report.endDate).toBe('2026-05-26');
        expect(report.entries).toEqual([
            { date: '2026-05-26', agent: 'opencode', model, inputTokens: 10, outputTokens: 2, cachedTokens: 3, totalTokens: 15, cost: 0 }
        ]);
    });
});

class FakeTokenUsageLoader implements LoadTokenUsageOutPort {
    loadedRange: TimeRange | undefined;

    constructor(private measurements: TokenUsageMeasurement[]) {}

    async loadTokenUsage(range?: TimeRange): Promise<TokenUsageMeasurement[]> {
        this.loadedRange = range;
        return this.measurements;
    }
}

class FakeCodingAgentUsageHandler implements CodingAgentUsageHandler {
    activated = false;

    constructor(
        readonly agent: string,
        readonly usagePath: string,
        private adapter: LoadTokenUsageOutPort
    ) {}

    createAdapter(): LoadTokenUsageOutPort {
        this.activated = true;
        return this.adapter;
    }
}

class CapturingPresenter implements ShowTokenUsageOutPort {
    report: TokenUsageReport | undefined;

    showTokenUsage(report: TokenUsageReport): void {
        this.report = report;
    }
}

class FakeTokenPricesLoader implements LoadTokenPricesOutPort {
    constructor(private tokenPrices: TokenPrices) {}

    async loadTokenPrices(): Promise<TokenPrices> {
        return this.tokenPrices;
    }
}

interface OpencodeFixtureRow {
    id?: string;
    timeCreated: number;
    model: string | null;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
}

function createOpencodeFixtureDatabase(table: 'session' | 'session_v2' = 'session'): DatabaseSync {
    const rows: OpencodeFixtureRow[] = [
        createOpencodeFixtureRow({ day: 1, model: 'plain-model', inputTokens: 100, outputTokens: 10, cacheReadTokens: 1, cacheWriteTokens: 1 }),
        createOpencodeFixtureRow({ day: 2, model: JSON.stringify({ id: 'gpt-5.5', providerID: 'openai' }), inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 }),
        createOpencodeFixtureRow({ day: 2, model: 'gpt-5.5', inputTokens: 5, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 6 }),
        createOpencodeFixtureRow({ day: 2, model: '', inputTokens: 999, outputTokens: 999, cacheReadTokens: 999, cacheWriteTokens: 999 }),
        createOpencodeFixtureRow({ day: 2, model: null, inputTokens: 999, outputTokens: 999, cacheReadTokens: 999, cacheWriteTokens: 999 }),
        createOpencodeFixtureRow({ day: 2, model: 'zero-model', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
    ];

    return createOpencodeTables({ [table]: rows });
}

function createOpencodeTables(tables: Partial<Record<'session' | 'session_v2', OpencodeFixtureRow[]>>): DatabaseSync {
    const database = new DatabaseSync(':memory:');
    for (const [table, rows] of Object.entries(tables)) {
        database.exec(`
            CREATE TABLE ${table} (
                id TEXT PRIMARY KEY,
                time_created INTEGER NOT NULL,
                model TEXT,
                tokens_input INTEGER NOT NULL,
                tokens_output INTEGER NOT NULL,
                tokens_cache_read INTEGER NOT NULL,
                tokens_cache_write INTEGER NOT NULL
            )
        `);
        const insert = database.prepare(`
            INSERT INTO ${table} (
                id, time_created, model, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        rows.forEach((row, index) => {
            insert.run(row.id ?? `${table}-${index}`, row.timeCreated, row.model, row.inputTokens, row.outputTokens, row.cacheReadTokens, row.cacheWriteTokens);
        });
    }

    return database;
}

function createOpencodeFixtureRow(row: Omit<OpencodeFixtureRow, 'timeCreated'> & { day: number }): OpencodeFixtureRow {
    return {
        id: row.id,
        timeCreated: new Date(2026, 5, row.day, 12, 0, 0, 0).getTime(),
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
        cacheWriteTokens: row.cacheWriteTokens
    };
}

async function withTempDirectory(action: (directory: string) => Promise<void>): Promise<void> {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'token-usage-'));

    try {
        await action(directory);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
}

async function createVibeSession(sessionDir: string, sessionName: string, meta: unknown): Promise<void> {
    const directory = path.join(sessionDir, sessionName);

    await fs.mkdir(directory);
    await fs.writeFile(path.join(directory, 'meta.json'), JSON.stringify(meta), 'utf8');
}

function unifiedVibeSession(totalTokens = 120, cachedInputTokens = 40, outputTokens = 20) {
    return {
        id: 'session-a', createdAt: new Date(2026, 5, 2, 12).getTime(), updatedAt: new Date(2026, 5, 3, 12).getTime(),
        tokenUsage: { inputTokens: totalTokens - outputTokens, outputTokens, totalTokens, cachedInputTokens },
        contextUsage: { inputTokens: 999_999, outputTokens: 999_999 }
    };
}

async function createUnifiedVibeSession(root: string, id: string, model: string | { id: string } | null = 'mistral-medium-3.5', sessionOverrides = {}, currentOverrides: { store_format_minor?: unknown } = {}): Promise<string> {
    const { createHash } = await import('node:crypto');
    const directory = path.join(root, 'unified', id);
    const generation = '0000000000000001';
    const generationDir = path.join(directory, 'generations', generation);
    await fs.mkdir(generationDir, { recursive: true });
    await fs.mkdir(path.join(directory, 'journal'));
    const writeDocument = async (name: string, value: unknown) => {
        const raw = JSON.stringify(value);
        await fs.writeFile(path.join(generationDir, name), raw + '\n');
        return { path: name, sha256: createHash('sha256').update(raw).digest('hex') };
    };
    const projection = await writeDocument('projection.json', {
        projection_state_version: 1, session_id: id, snapshot_sequence: 10, watermark: 0,
        snapshot: { session: { ...unifiedVibeSession(), ...sessionOverrides } }
    });
    const runtime = await writeDocument('runtime.json', {
        runtime_state_version: 3, session_id: id, snapshot_sequence: 10, session_metadata: model === '' ? {} : { active_model: model }
    });
    const manifest = await writeDocument('manifest.json', {
        manifest_version: 1, session_id: id, generation, snapshot_sequence: 10,
        projection_state: projection, runtime_state: runtime,
        recovery_journal_segment: { path: 'journal/0000000000000011.jsonl', first_sequence: 11 }
    });
    await fs.writeFile(path.join(directory, 'CURRENT'), JSON.stringify({
        store_format: 'mistral.vibe.unified-session-store/v1', store_format_minor: 8,
        session_id: id, generation, snapshot_sequence: 10, manifest_sha256: manifest.sha256, ...currentOverrides
    }));
    await fs.writeFile(path.join(directory, 'journal', '0000000000000011.jsonl'), '');
    return directory;
}

interface CodexTokenCount {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
}

async function createCodexTranscript(codexHomeDir: string, relativePath: string[], events: unknown[]): Promise<void> {
    const transcriptPath = path.join(codexHomeDir, ...relativePath);

    await fs.mkdir(path.dirname(transcriptPath), { recursive: true });
    await fs.writeFile(transcriptPath, events.map((event) => JSON.stringify(event)).join('\n'), 'utf8');
}

function createCodexSessionMeta(id: string, timestamp: string): unknown {
    return {
        timestamp,
        type: 'session_meta',
        payload: {
            id,
            timestamp,
            originator: 'codex-tui'
        }
    };
}

function createCodexTurnContext(timestamp: string, model: string): unknown {
    return {
        timestamp,
        type: 'turn_context',
        payload: {
            model
        }
    };
}

function createCodexTokenCount(timestamp: string, totalUsage: CodexTokenCount): unknown {
    return {
        timestamp,
        type: 'event_msg',
        payload: {
            type: 'token_count',
            info: {
                total_token_usage: {
                    input_tokens: totalUsage.inputTokens,
                    cached_input_tokens: totalUsage.cachedInputTokens,
                    output_tokens: totalUsage.outputTokens,
                    total_tokens: totalUsage.inputTokens + totalUsage.outputTokens
                },
                last_token_usage: {
                    input_tokens: totalUsage.inputTokens,
                    cached_input_tokens: totalUsage.cachedInputTokens,
                    output_tokens: totalUsage.outputTokens,
                    total_tokens: totalUsage.inputTokens + totalUsage.outputTokens
                }
            }
        }
    };
}

interface JunieModelUsage {
    model: string;
    cost: number;
    inputTokens: number;
    cacheInputTokens: number;
    cacheCreateTokens: number;
    outputTokens: number;
}

async function createJunieSession(sessionsDir: string, sessionId: string, events: unknown[]): Promise<void> {
    const directory = path.join(sessionsDir, sessionId);

    await fs.mkdir(directory);
    await fs.writeFile(path.join(directory, 'events.jsonl'), events.map((event) => JSON.stringify(event)).join('\n'), 'utf8');
}

function createJunieUsageEvent(timestampMs: number, modelUsage: JunieModelUsage): unknown {
    return {
        kind: 'SessionA2uxEvent',
        event: {
            state: 'IN_PROGRESS',
            agentEvent: {
                kind: 'LlmResponseMetadataEvent',
                agent: { kind: 'MainAgent', id: 'main', name: 'main' },
                modelUsage: [
                    {
                        model: modelUsage.model,
                        cost: modelUsage.cost,
                        inputTokens: modelUsage.inputTokens,
                        cacheInputTokens: modelUsage.cacheInputTokens,
                        cacheCreateTokens: modelUsage.cacheCreateTokens,
                        outputTokens: modelUsage.outputTokens,
                        time: 0
                    }
                ]
            }
        },
        timestampMs
    };
}

function createJunieStatusEvent(timestampMs: number): unknown {
    return {
        kind: 'SessionA2uxEvent',
        event: {
            state: 'IN_PROGRESS',
            agentEvent: {
                kind: 'AgentCurrentStatusUpdatedEvent',
                agent: { kind: 'MainAgent', id: 'main', name: 'main' },
                status: 'Thinking'
            }
        },
        timestampMs
    };
}
