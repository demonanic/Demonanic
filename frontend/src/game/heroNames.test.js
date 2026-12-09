import { createHeroModel, generateHeroName, HERO_NAME_MAX_LENGTH, normalizeClasslessHero, serializeGameState } from "./heroModel";
import { createNewState, recruitHero, renameHero, setClasslessSquad } from "./logic";

describe("classless hero naming", () => {
  test("generates readable deterministic name combinations and avoids roster duplicates", () => {
    const first = generateHeroName([], () => 0);
    const next = generateHeroName([first], () => 0);
    expect(first).toBe("Aster Ashvale");
    expect(next).not.toBe(first);
    expect(next.length).toBeLessThanOrEqual(HERO_NAME_MAX_LENGTH);
    expect(createHeroModel({ rng: () => 0 }).identity.name).toBe(first);
  });

  test("starting squad and recruits get unique generated names", () => {
    const state = createNewState();
    expect(setClasslessSquad(state)).toBe(true);
    state.gold = 50000;
    expect(state.heroes.every((hero) => !!hero.identity.name)).toBe(true);
    expect(state.heroes.some((hero) => /^Hero \d+$/.test(hero.identity.name))).toBe(false);
    const startingName = state.heroes[0].identity.name;
    expect(recruitHero(state)).toBe(true);
    expect(state.heroes[1].identity.name).not.toBe(startingName);
    expect(new Set(state.heroes.map((hero) => hero.identity.name)).size).toBe(2);
  });

  test("rename updates the canonical classless identity in squad and bench, and rejects blank names", () => {
    const state = createNewState();
    state.heroes = [createHeroModel({ id: "name-squad", name: "Old Name" })];
    state.bench = [createHeroModel({ id: "name-bench", name: "Reserve Name" })];

    expect(renameHero(state, "squad", 0, "  Aster   Vale  ")).toBe(true);
    expect(state.heroes[0].identity.name).toBe("Aster Vale");
    expect(renameHero(state, "bench", 0, "Bryn Ashvale")).toBe(true);
    expect(state.bench[0].identity.name).toBe("Bryn Ashvale");
    const priorName = state.heroes[0].identity.name;
    expect(renameHero(state, "squad", 0, "   ")).toBe(false);
    expect(state.heroes[0].identity.name).toBe(priorName);
    const saved = serializeGameState(state);
    expect(normalizeClasslessHero(saved.heroes[0]).identity.name).toBe(priorName);
  });
});
