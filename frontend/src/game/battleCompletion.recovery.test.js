import { createNewState, createHero } from "./logic";
import { createHeroModel } from "./heroModel";
import { stageBattleCompletion, waveClearRecoveryAmount } from "./battleCompletion";

function stage(state, { victory, hp, maxHp = 300 }) {
  const id = state.heroes[0].cls ? state.heroes[0].id : state.heroes[0].identity.id;
  const runtimeHeroes = state.heroes.map((hero) => hero.cls
    ? { ...hero, hp }
    : { ...hero, combat: { ...hero.combat, hp, maxHp } });
  const sim = { ...state, heroes: runtimeHeroes };
  const result = { victory, reason: victory ? "cleared" : "heroes", total: 1, castleEscaped: 0, killed: 1, xpGains: { heroes: {}, towers: {} } };
  const completion = stageBattleCompletion({ state, sim, result, heroIds: [id], waveNumber: 1 });
  const draft = JSON.parse(JSON.stringify(state));
  completion.applyToDraft(draft);
  return { draft, completion };
}

describe("successful wave recovery", () => {
  beforeAll(() => {
    if (!global.structuredClone) global.structuredClone = (value) => JSON.parse(JSON.stringify(value));
  });

  test("restores 50% of missing HP, while endurance adds a bounded recovery bonus", () => {
    const state = createNewState();
    state.heroes = [createHeroModel({ id: "recovery-hero" })];
    state.heroes[0].combat.hp = 100;
    const { draft, completion } = stage(state, { victory: true, hp: 100 });
    expect(completion.victory).toBe(true);
    expect(draft.heroes[0].combat.hp).toBe(200);

    const durable = createHeroModel({ id: "endurance-hero" });
    durable.endurance = 10;
    expect(waveClearRecoveryAmount(durable, 200)).toBeCloseTo(110);
    durable.endurance = 1000;
    expect(waveClearRecoveryAmount(durable, 200)).toBe(120);
  });

  test("does not heal defeated heroes or heroes after a failed wave", () => {
    const defeated = createNewState();
    defeated.heroes = [createHeroModel({ id: "fallen-hero" })];
    defeated.heroes[0].combat.hp = 0;
    expect(stage(defeated, { victory: true, hp: 0 }).draft.heroes[0].combat.hp).toBe(0);

    const failed = createNewState();
    failed.heroes = [createHeroModel({ id: "wounded-hero" })];
    failed.heroes[0].combat.hp = 100;
    expect(stage(failed, { victory: false, hp: 100 }).draft.heroes[0].combat.hp).toBe(100);
  });

  test("keeps legacy class heroes on the same recovery rule", () => {
    const state = createNewState();
    state.heroes = [createHero("archer")];
    const maxHp = state.heroes[0].maxHp;
    const { draft } = stage(state, { victory: true, hp: maxHp / 2 });
    expect(draft.heroes[0].hp).toBe(maxHp * 0.75);
  });
});
