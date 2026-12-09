import { Engine } from "./engine";
import { classlessRecruitCost } from "./config";
import { buildWave, createNewState, createTower } from "./logic";
import { createHeroModel } from "./heroModel";

const CONFIGS = [
  { name: "round1-baseline-600", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true },
  { name: "count-75pct", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { enemyCountMultiplier: 0.75 } },
  { name: "hp-75pct", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { enemyHpMultiplier: 0.75, bossHpMultiplier: 0.75 } },
  { name: "damage-75pct", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { enemyDamageMultiplier: 0.75 } },
  { name: "specialists-half", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { specialistMultiplier: 0.5 } },
  { name: "specialists-70pct", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { specialistMultiplier: 0.7 } },
  { name: "specialists-half-hp-90", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { specialistMultiplier: 0.5, enemyHpMultiplier: 0.9, bossHpMultiplier: 0.9 } },
  { name: "specialists-half-count-90", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { specialistMultiplier: 0.5, enemyCountMultiplier: 0.9 } },
  { name: "w4-5-specialists-half-hp-90", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { fromWave: 4, specialistMultiplier: 0.5, enemyHpMultiplier: 0.9, bossHpMultiplier: 0.9 } },
  { name: "selected-recruit-525", recoveryFraction: 0.5, firstRecruit: 525, disableProductionTune: true, wave: { fromWave: 4, specialistMultiplier: 0.5, enemyHpMultiplier: 0.9, bossHpMultiplier: 0.9 } },
  { name: "selected-tower-first-525", recoveryFraction: 0.5, firstRecruit: 525, initialTower: true, disableProductionTune: true, wave: { fromWave: 4, specialistMultiplier: 0.5, enemyHpMultiplier: 0.9, bossHpMultiplier: 0.9 } },
  { name: "selected-tower-first-600", recoveryFraction: 0.5, firstRecruit: 600, initialTower: true, disableProductionTune: true, wave: { fromWave: 4, specialistMultiplier: 0.5, enemyHpMultiplier: 0.9, bossHpMultiplier: 0.9 } },
  { name: "selected-recruit-450", recoveryFraction: 0.5, firstRecruit: 450, disableProductionTune: true, wave: { fromWave: 4, specialistMultiplier: 0.5, enemyHpMultiplier: 0.9, bossHpMultiplier: 0.9 } },
  { name: "count-80-damage-85", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true, wave: { enemyCountMultiplier: 0.8, enemyDamageMultiplier: 0.85 } },
  { name: "recruit-525", recoveryFraction: 0.5, firstRecruit: 525, disableProductionTune: true },
  { name: "recruit-450", recoveryFraction: 0.5, firstRecruit: 450, disableProductionTune: true },
];

function seeded(seed) {
  let value = seed >>> 0;
  return () => {
    value = (1664525 * value + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function runCampaign(seed, config) {
  const state = createNewState();
  state.heroes = [createHeroModel({ id: `sim-${seed}-1`, name: "Sim 1" })];
  state.needsSquad = false;
  state.gold = 500;
  if (config.initialTower) {
    state.gold -= 100;
    state.stone -= 20;
    state.towers = [createTower("archer", 140, 360)];
  }
  const random = seeded(seed);
  let firstRecruitWave = null;
  let failedAt = null;
  const waves = [];
  let goldBeforeRecruit = null;
  let recoveredHp = 0;

  for (let waveNumber = 1; waveNumber <= 5; waveNumber += 1) {
    state.wave = waveNumber;
    while (state.heroes.length < 6 && state.gold >= classlessRecruitCost(state.heroes.length, config.firstRecruit)) {
      const price = classlessRecruitCost(state.heroes.length, config.firstRecruit);
      if (firstRecruitWave == null) {
        goldBeforeRecruit = state.gold;
        firstRecruitWave = waveNumber;
      }
      state.gold -= price;
      state.heroes.push(createHeroModel({ id: `sim-${seed}-${state.heroes.length + 1}`, name: `Sim ${state.heroes.length + 1}` }));
    }
    const wave = buildWave(state, random, { ...config, ...(config.wave || {}) });
    const battleState = JSON.parse(JSON.stringify(state));
    const originalRandom = Math.random;
    Math.random = random;
    const engine = new Engine({ getContext: () => null }, battleState, wave);
    while (!engine.ended && engine.time < 600) engine.update(0.1);
    Math.random = originalRandom;
    const cleared = engine.ended && engine.spawnQueue.length === 0 && engine.active.length === 0 && engine.heroes.some((hero) => hero.alive);
    const survivors = engine.heroes.map((hero) => ({ hp: hero.ref.hp, maxHp: hero.d.maxHp, endurance: hero.ref.endurance || 0 }));
    waves.push({ wave: waveNumber, clear: cleared, deaths: engine.heroes.filter((hero) => !hero.alive).length,
      seconds: Number(engine.time.toFixed(1)), goldAfter: Math.floor(battleState.gold),
      enemyHpPool: wave.enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0),
      enemyHpByTier: wave.enemies.reduce((sum, enemy) => { sum[enemy.tier] = (sum[enemy.tier] || 0) + enemy.maxHp; return sum; }, {}),
      enemyComposition: wave.enemies.reduce((sum, enemy) => { sum[enemy.type] = (sum[enemy.type] || 0) + 1; return sum; }, {}),
      damageTaken: Math.max(0, state.heroes.reduce((sum, hero) => sum + hero.combat.hp, 0) - survivors.reduce((sum, hero) => sum + Math.max(0, hero.hp), 0)),
      goldEarned: Math.floor(battleState.gold - state.gold) });
    if (!cleared) {
      failedAt = waveNumber;
      break;
    }
    for (let index = 0; index < state.heroes.length; index += 1) {
      const runtime = survivors[index];
      const missing = Math.max(0, runtime.maxHp - runtime.hp);
      recoveredHp += missing * config.recoveryFraction;
      state.heroes[index].combat.hp = runtime.hp > 0
        ? Math.min(runtime.maxHp, runtime.hp + missing * config.recoveryFraction)
        : 0;
    }
    state.gold = battleState.gold;
    state.kills = battleState.kills;
    state.vault = battleState.vault;
    state.castleHp = battleState.castleHp;
  }
  const goldRemaining = Math.floor(state.gold);
  const hpRemaining = state.heroes.reduce((sum, hero) => sum + hero.combat.hp, 0);
  const hpCapacity = state.heroes.reduce((sum, hero) => sum + hero.combat.maxHp, 0);
  const heroDeaths = waves.reduce((sum, wave) => sum + wave.deaths, 0);
  return { seed, config: config.name, waves, clearedWaves: waves.filter((wave) => wave.clear).length,
    failedAt, firstRecruitWave, goldBeforeRecruit, goldRemaining, heroes: state.heroes.length,
    hpRemaining: Math.round(hpRemaining), hpCapacity, recoveredHp: Math.round(recoveredHp), heroDeaths };
}

function summarize(trials) {
  return {
    n: trials.length,
    clearsByWave: [1, 2, 3, 4, 5].map((wave) => {
      const reached = trials.filter((trial) => trial.waves.some((entry) => entry.wave === wave));
      return `${wave}:${reached.filter((trial) => trial.waves.find((entry) => entry.wave === wave)?.clear).length}/${trials.length}`;
    }),
    waveDiagnostics: [1, 2, 3, 4, 5].map((wave) => {
      const entries = trials.flatMap((trial) => trial.waves.filter((entry) => entry.wave === wave));
      const mean = (key) => entries.length ? Number((entries.reduce((sum, entry) => sum + entry[key], 0) / entries.length).toFixed(1)) : 0;
      const types = [...new Set(entries.flatMap((entry) => Object.keys(entry.enemyComposition)))];
      const compositionPerRun = Object.fromEntries(types.map((type) => [type,
        Number((entries.reduce((sum, entry) => sum + (entry.enemyComposition[type] || 0), 0) / Math.max(1, entries.length)).toFixed(2))]));
      return { wave, reached: entries.length, meanEnemyHpPool: mean("enemyHpPool"), meanHeroDamageTaken: mean("damageTaken"), meanGoldEarned: mean("goldEarned"), meanCompositionPerRun: compositionPerRun };
    }),
    averageClearedWaves: Number((trials.reduce((sum, trial) => sum + trial.clearedWaves, 0) / trials.length).toFixed(2)),
    failures: trials.filter((trial) => trial.failedAt).length,
    totalClearRatePct: Number((trials.reduce((sum, trial) => sum + trial.clearedWaves, 0) / (trials.length * 5) * 100).toFixed(1)),
    meanRecruitWave: Number((trials.reduce((sum, trial) => sum + (trial.firstRecruitWave || 6), 0) / trials.length).toFixed(2)),
    recruitByWave3: trials.filter((trial) => trial.firstRecruitWave && trial.firstRecruitWave <= 3).length,
    meanGoldRemaining: Math.round(trials.reduce((sum, trial) => sum + trial.goldRemaining, 0) / trials.length),
    meanHeroesAtEnd: Number((trials.reduce((sum, trial) => sum + trial.heroes, 0) / trials.length).toFixed(2)),
    meanRecoveredHp: Math.round(trials.reduce((sum, trial) => sum + trial.recoveredHp, 0) / trials.length),
    meanHeroDeaths: Number((trials.reduce((sum, trial) => sum + trial.heroDeaths, 0) / trials.length).toFixed(2)),
    towerFirstTrials: trials.filter((trial) => trial.config.includes("tower-first")).length,
  };
}

function runWave5Setup(seed, setup, waveOverrides = null) {
  const state = createNewState();
  state.wave = 5;
  state.heroes = Array.from({ length: setup === "two-heroes" ? 2 : 1 }, (_, index) => createHeroModel({ id: `w5-${seed}-${index}` }));
  if (setup === "one-hero-plus-archer-tower") state.towers = [createTower("archer", 140, 360)];
  const random = seeded(seed);
  const wave = buildWave(state, random, waveOverrides);
  const battleState = JSON.parse(JSON.stringify(state));
  const originalRandom = Math.random;
  Math.random = random;
  const engine = new Engine({ getContext: () => null }, battleState, wave);
  while (!engine.ended && engine.time < 600) engine.update(0.1);
  Math.random = originalRandom;
  const clear = engine.ended && !engine.spawnQueue.length && !engine.active.length && engine.heroes.some((hero) => hero.alive);
  return { seed, setup, clear, deaths: engine.heroes.filter((hero) => !hero.alive).length, seconds: Number(engine.time.toFixed(1)) };
}

describe("seeded hero recovery and recruitment balance experiment", () => {
  test("compares unchanged baseline and recovery/recruit price candidates on paired seeds", () => {
    const results = Object.fromEntries(CONFIGS.map((config) => [config.name,
      Array.from({ length: 30 }, (_, index) => runCampaign(91001 + index, config))]));
    const summaries = Object.fromEntries(Object.entries(results).map(([name, trials]) => [name, summarize(trials)]));
    // Second iteration expands the Round 1 control and promising single-variable/combined candidates.
    const promising = [CONFIGS[0], CONFIGS[4], CONFIGS[5], CONFIGS[6], CONFIGS[13], CONFIGS[14], CONFIGS[15]];
    const iterationTwo = Object.fromEntries(promising.map((config) => [config.name,
      Array.from({ length: 50 }, (_, index) => runCampaign(92001 + index, config))]));
    const secondSummaries = Object.fromEntries(Object.entries(iterationTwo).map(([name, trials]) => [name, summarize(trials)]));
    const iterationThree = Object.fromEntries([CONFIGS[0], CONFIGS[6], CONFIGS[8], CONFIGS[9], CONFIGS[10], CONFIGS[11], CONFIGS[12]].map((config) => [config.name,
      Array.from({ length: 50 }, (_, index) => runCampaign(94001 + index, config))]));
    const thirdSummaries = Object.fromEntries(Object.entries(iterationThree).map(([name, trials]) => [name, summarize(trials)]));
    const strongest = CONFIGS[8];
    const iterationFour100 = Object.fromEntries([CONFIGS[0], strongest].map((config) => [config.name,
      Array.from({ length: 100 }, (_, index) => runCampaign(95001 + index, config))]));
    const fourthSummaries = Object.fromEntries(Object.entries(iterationFour100).map(([name, trials]) => [name, summarize(trials)]));
    const wave5Setups = Object.fromEntries(["two-heroes", "one-hero-plus-archer-tower"].map((setup) => [setup,
      Object.fromEntries([["round1-baseline", null], ["w4-5-tuned", strongest.wave]].map(([name, overrides]) => [name,
        Array.from({ length: 100 }, (_, index) => runWave5Setup(96001 + index, setup, overrides))]))]));
    const wave5SetupSummaries = Object.fromEntries(Object.entries(wave5Setups).map(([setup, candidates]) => [setup,
      Object.fromEntries(Object.entries(candidates).map(([name, trials]) => [name,
        { n: trials.length, clears: trials.filter((trial) => trial.clear).length,
          meanDeaths: Number((trials.reduce((sum, trial) => sum + trial.deaths, 0) / trials.length).toFixed(2)) }]))]));
    const compact = (summary) => ({ clearsByWave: summary.clearsByWave, totalClearRatePct: summary.totalClearRatePct,
      failures: summary.failures, meanRecruitWave: summary.meanRecruitWave, recruitByWave3: summary.recruitByWave3,
      meanGoldRemaining: summary.meanGoldRemaining, meanHeroDeaths: summary.meanHeroDeaths, waveDiagnostics: summary.waveDiagnostics });
    // eslint-disable-next-line no-console
    console.log("HERO_RECOVERY_RECRUITMENT_SIMULATION", JSON.stringify({ iterationOne30: Object.fromEntries(Object.entries(summaries).map(([key, value]) => [key, compact(value)])),
      iterationTwo50: Object.fromEntries(Object.entries(secondSummaries).map(([key, value]) => [key, compact(value)])),
      iterationThree50: Object.fromEntries(Object.entries(thirdSummaries).map(([key, value]) => [key, compact(value)])),
      iterationFour100: Object.fromEntries(Object.entries(fourthSummaries).map(([key, value]) => [key, compact(value)])), wave5SetupSummaries,
      recruitmentCurve: [450, 525, 600].map((price) => ({ first: classlessRecruitCost(1, price), second: classlessRecruitCost(2, price), third: classlessRecruitCost(3, price), fourth: classlessRecruitCost(4, price) })) }));
    expect(Object.values(results).every((trials) => trials.length === 30)).toBe(true);
    expect(Object.values(iterationTwo).every((trials) => trials.length === 50)).toBe(true);
    expect(Object.values(iterationThree).every((trials) => trials.length === 50)).toBe(true);
    expect(Object.values(iterationFour100).every((trials) => trials.length === 100)).toBe(true);
    expect(Object.values(results).flat().every((trial) => trial.waves.length > 0)).toBe(true);
  });

  test("Round2 production candidate versus paired Round1 economy control", () => {
    const candidates = [
      { name: "round1-control-600", recoveryFraction: 0.5, firstRecruit: 600, disableProductionTune: true },
      { name: "round2-production-600", recoveryFraction: 0.5, firstRecruit: 600 },
      { name: "round2-production-525", recoveryFraction: 0.5, firstRecruit: 525 },
      { name: "round2-tower-first-525", recoveryFraction: 0.5, firstRecruit: 525, initialTower: true },
      { name: "round2-production-450", recoveryFraction: 0.5, firstRecruit: 450 },
    ];
    const campaigns = Object.fromEntries(candidates.map((config) => [config.name,
      Array.from({ length: 100 }, (_, index) => runCampaign(97001 + index, config))]));
    const campaignSummaries = Object.fromEntries(Object.entries(campaigns).map(([name, trials]) => [name, summarize(trials)]));
    const wave5Setups = Object.fromEntries(["two-heroes", "one-hero-plus-archer-tower"].map((setup) => [setup,
      Object.fromEntries([["round1-control", { disableProductionTune: true }], ["round2-production", null]].map(([name, overrides]) => {
        const trials = Array.from({ length: 100 }, (_, index) => runWave5Setup(98001 + index, setup, overrides));
        return [name, { n: trials.length, clears: trials.filter((trial) => trial.clear).length,
          meanDeaths: Number((trials.reduce((sum, trial) => sum + trial.deaths, 0) / trials.length).toFixed(2)) }];
      }))]));
    const compact = (summary) => ({ clearsByWave: summary.clearsByWave, totalClearRatePct: summary.totalClearRatePct,
      failures: summary.failures, meanRecruitWave: summary.meanRecruitWave, recruitByWave3: summary.recruitByWave3,
      meanGoldRemaining: summary.meanGoldRemaining, meanHeroDeaths: summary.meanHeroDeaths, waveDiagnostics: summary.waveDiagnostics });
    // eslint-disable-next-line no-console
    console.log("ROUND2_FINAL_PRODUCTION", JSON.stringify({ campaigns: Object.fromEntries(Object.entries(campaignSummaries).map(([name, summary]) => [name, compact(summary)])),
      wave5Setups, recruitmentCurve: [450, 525, 600].map((price) => ({ first: classlessRecruitCost(1, price), second: classlessRecruitCost(2, price), third: classlessRecruitCost(3, price), fourth: classlessRecruitCost(4, price) })) }));
    expect(Object.values(campaigns).every((trials) => trials.length === 100)).toBe(true);
  });
});
