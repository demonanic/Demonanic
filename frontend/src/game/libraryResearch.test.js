import { createNewState, setClasslessSquad, enrollAcademyHero, advanceAcademyTraining, swapHero, retireHero } from "./logic";
import { createHeroModel } from "./heroModel";
import { normalizeState } from "../context/GameProvider";
import {
  SPELL_DATABASE, createSpellBlueprint, startSpellResearch, advanceLibraryResearch,
  librarySuccessChance, ensureMageSpellData, mageCanUseSpell, unlockMageSecondaryAffinity,
  resolveLibraryCompletion, ensureResearchMageBenched, randomDiscoveryPool, randomDiscoveryAlternatives, heroIsBusy, spellHeroId,
} from "./libraryResearch";

function libraryState() {
  const state = createNewState(["mage", "knight", "archer", "rouge"]);
  state.buildings = { library: { level: 1, hp: 1000, maxHp: 1000, unlocked: true } };
  state.gold = 1000;
  state.stone = 500;
  state.heroes[0].primaryAffinity = "fire";
  state.heroes[0].secondaryAffinity = null;
  ensureMageSpellData(state.heroes[0]);
  return state;
}

test("custom discovery is assigned to a compatible mage and uses their Intelligence", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  mage.stats.intelligence = 20;
  expect(librarySuccessChance(state, 20)).toBeGreaterThan(45);
  const result = createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "fire", effect: "area", roll: () => 0 });
  expect(result.ok).toBe(true);
  expect(result.blueprint.mageId).toBe(mage.id);
  expect(result.blueprint.element).toBe("fire");
  expect(state.gold).toBe(920);
  expect(state.stone).toBe(480);
});

test("classless heroes can use custom and random discovery with the selected hero's actual requirements", () => {
  const state = createNewState();
  setClasslessSquad(state);
  state.heroes.push(createHeroModel({ id: "second-classless-hero", name: "Second Hero" }));
  state.buildings = { library: { level: 1, hp: 1000, maxHp: 1000, unlocked: true } };
  state.gold = 1000;
  state.stone = 500;
  const [first, second] = state.heroes;
  first.primaryAffinity = "fire";
  first.secondaryAffinity = null;
  first.combat.stats.intelligence = 30;
  second.primaryAffinity = "fire";
  second.secondaryAffinity = null;
  second.combat.stats.intelligence = 10;
  expect([...state.heroes, ...state.bench].every((hero) => !hero.cls)).toBe(true);

  const custom = createSpellBlueprint(state, { mageId: spellHeroId(first), mode: "custom", element: "fire", effect: "area", roll: () => 0 });
  expect(custom.ok).toBe(true);
  expect(custom.chance).toBe(librarySuccessChance(state, first.combat.stats.intelligence));

  const random = createSpellBlueprint(state, { mageId: spellHeroId(second), mode: "random", roll: () => 0 });
  expect(random.ok).toBe(true);
  expect(random.blueprint.mageId).toBe(spellHeroId(second));
  expect(random.chance).toBe(librarySuccessChance(state, second.combat.stats.intelligence));
});

test("incompatible affinity cannot discover a spell and does not charge resources", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  const before = [state.gold, state.stone];
  const result = createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "ice", effect: "area", roll: () => 0 });
  expect(result).toEqual({ ok: false, reason: "incompatible" });
  expect([state.gold, state.stone]).toEqual(before);
});

test("failed discovery consumes the attempt cost without adding a blueprint", () => {
  const state = libraryState();
  const result = createSpellBlueprint(state, { mageId: state.heroes[0].id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0.99 });
  expect(result.ok).toBe(false);
  expect(result.reason).toBe("roll");
  expect(state.libraryBlueprints).toHaveLength(0);
  expect(state.libraryFailedDesigns).toBe(1);
});

test("research removes its mage from the active squad and completion enters only that mage's spellbook", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  const found = createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0 });
  const started = startSpellResearch(state, found.blueprint.id, 2);
  expect(started.ok).toBe(true);
  expect(state.heroes.some((hero) => hero.id === mage.id)).toBe(false);
  expect(state.bench.some((hero) => hero.id === mage.id)).toBe(true);
  expect(state.libraryResearch.remainingSeconds).toBe(7200);
  expect(advanceLibraryResearch(state, 3600)).toBe(false);
  const completed = advanceLibraryResearch(state, 3600);
  expect(completed.name).toBe(found.blueprint.name);
  expect(mage.spellbook).toHaveLength(1);
  expect(state.librarySpells || []).toHaveLength(0);
  expect(state.libraryBlueprints).toHaveLength(0);
  expect(state.libraryResearch).toBe(null);
  expect(state.libraryCompletionNotice.mageId).toBe(mage.id);
});

test("destroyed Library blocks discovery and pauses paid research without losing progress", () => {
  const state = libraryState();
  const hero = state.heroes[0];
  const found = createSpellBlueprint(state, { mageId: hero.id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0 });
  expect(startSpellResearch(state, found.blueprint.id, 1).ok).toBe(true);
  state.buildings.library.hp = 0;

  expect(createSpellBlueprint(state, { mageId: state.heroes[0].id, mode: "random", roll: () => 0 })).toMatchObject({ ok: false, reason: "library" });
  expect(advanceLibraryResearch(state, 600)).toBe(false);
  expect(state.libraryResearch.remainingSeconds).toBe(3600);

  state.buildings.library.hp = state.buildings.library.maxHp;
  expect(advanceLibraryResearch(state, 600)).toBe(false);
  expect(state.libraryResearch.remainingSeconds).toBe(3000);
});

test("completion can return the mage by replacing the lowest-level hero and sending that hero to roster", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  const found = createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0 });
  startSpellResearch(state, found.blueprint.id, 1);
  advanceLibraryResearch(state, 3600);
  state.heroes[0].level = 8;
  state.heroes[1].level = 2;
  state.heroes[2].level = 1;
  const displacedId = state.heroes[2].id;
  expect(resolveLibraryCompletion(state, "return")).toBe(true);
  expect(state.heroes.some((hero) => hero.id === mage.id)).toBe(true);
  expect(state.bench.some((hero) => hero.id === displacedId)).toBe(true);
  expect(state.libraryCompletionNotice).toBe(null);
});

test("send to roster leaves active lineup unchanged", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  const found = createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0 });
  startSpellResearch(state, found.blueprint.id, 1);
  advanceLibraryResearch(state, 3600);
  const ids = state.heroes.map((hero) => hero.id);
  expect(resolveLibraryCompletion(state, "roster")).toBe(true);
  expect(state.heroes.map((hero) => hero.id)).toEqual(ids);
  expect(state.bench.some((hero) => hero.id === mage.id)).toBe(true);
});

test("legacy active research moves its assigned mage out of the squad during save normalization", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  state.bench.push({ id: "reserve-1", cls: "knight", name: "Reserve Knight", level: 2, hp: 100 });
  state.libraryResearch = { mageId: mage.id, blueprintId: "legacy-blueprint", remainingSeconds: 1800, durationSeconds: 3600 };
  const changed = ensureResearchMageBenched(state);
  expect(changed).toBe(true);
  expect(state.heroes.some((hero) => hero.id === mage.id)).toBe(false);
  expect(state.bench.some((hero) => hero.id === mage.id)).toBe(true);
  expect(state.heroes.length).toBe(4);
});

test("secondary affinity unlocks at level ten and respects Intelligence requirements", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  expect(mageCanUseSpell(mage, SPELL_DATABASE.find((spell) => spell.element === "ice"))).toBe(false);
  expect(unlockMageSecondaryAffinity(mage, "ice")).toEqual({ ok: false, reason: "level" });
  mage.level = 10;
  expect(unlockMageSecondaryAffinity(mage, "ice")).toEqual({ ok: true, element: "ice" });
  mage.stats.intelligence = 10;
  expect(mageCanUseSpell(mage, SPELL_DATABASE.find((spell) => spell.id === "glacier_bind"))).toBe(false);
  mage.stats.intelligence = 20;
  expect(mageCanUseSpell(mage, SPELL_DATABASE.find((spell) => spell.id === "glacier_bind"))).toBe(true);
});

test("random discovery selects only spells compatible with the assigned mage", () => {
  const state = libraryState();
  const result = createSpellBlueprint(state, { mageId: state.heroes[0].id, mode: "random", roll: () => 0 });
  expect(result.ok).toBe(true);
  expect(result.blueprint.element).toBe("fire");
});

test("random discovery includes remaining eligible spells when a level-one book has one of two slots occupied", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  mage.level = 1;
  mage.stats.intelligence = 13;
  mage.spellbook = [SPELL_DATABASE.find((spell) => spell.id === "ember_bolt")];
  mage.equippedSpells = ["ember_bolt"];

  expect(randomDiscoveryPool(state, mage).map((spell) => spell.id)).toEqual(["cinder_field", "flare_bind"]);
  const result = createSpellBlueprint(state, { mageId: mage.id, mode: "random", roll: () => 0 });
  expect(result.ok).toBe(true);
  expect(result.blueprint.catalogId).toBe("cinder_field");
});

test("random discovery reports a genuinely exhausted affinity pool without charging the attempt", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  mage.level = 1;
  mage.primaryAffinity = "ice";
  mage.secondaryAffinity = null;
  mage.stats.intelligence = 13;
  mage.spellbook = [SPELL_DATABASE.find((spell) => spell.id === "glacier_bind")];
  mage.equippedSpells = ["glacier_bind"];
  const before = [state.gold, state.stone];
  const roll = jest.fn(() => 0);

  expect(randomDiscoveryPool(state, mage)).toEqual([]);
  expect(createSpellBlueprint(state, { mageId: mage.id, mode: "random", roll }))
    .toEqual({ ok: false, reason: "incompatible" });
  expect(roll).not.toHaveBeenCalled();
  expect([state.gold, state.stone]).toEqual(before);
});

test("empty random pool explains Intelligence and affinity routes without changing eligibility", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  mage.primaryAffinity = "ice";
  mage.secondaryAffinity = null;
  mage.stats.intelligence = 13;
  mage.spellbook = [SPELL_DATABASE.find((spell) => spell.id === "glacier_bind")];
  const alternatives = randomDiscoveryAlternatives(state, mage);
  expect(alternatives.eligible).toEqual([]);
  expect(alternatives.intelligenceLocked.map((spell) => spell.id)).toEqual(["shard_burst", "rime_lance"]);
  expect(alternatives.affinityLocked.length).toBeGreaterThan(0);
  const before = [state.gold, state.stone];
  expect(createSpellBlueprint(state, { mageId: mage.id, mode: "random", roll: () => 0 }))
    .toEqual({ ok: false, reason: "incompatible" });
  expect([state.gold, state.stone]).toEqual(before);
});

test("random discovery excludes known and already-pending catalog spells only for their mage", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  mage.stats.intelligence = 13;
  mage.spellbook = [SPELL_DATABASE.find((spell) => spell.id === "ember_bolt")];
  state.libraryBlueprints = [{ id: "pending", mageId: mage.id, catalogId: "cinder_field" }];
  const otherMage = {
    ...mage,
    id: "other-mage",
    spellbook: [],
    primaryAffinity: "fire",
    secondaryAffinity: null,
  };

  expect(randomDiscoveryPool(state, mage).map((spell) => spell.id)).toEqual(["flare_bind"]);
  expect(randomDiscoveryPool(state, otherMage).map((spell) => spell.id)).toContain("ember_bolt");
});

test.each([
  [12, ["ember_bolt", "cinder_field"]],
  [13, ["ember_bolt", "cinder_field", "flare_bind"]],
  [14, ["ember_bolt", "cinder_field", "flare_bind"]],
])("random pool respects spell Intelligence thresholds at Intelligence %i", (intelligence, expected) => {
  const state = libraryState();
  const mage = state.heroes[0];
  mage.stats.intelligence = intelligence;
  expect(randomDiscoveryPool(state, mage).map((spell) => spell.id)).toEqual(expected);
});

test("spellbook capacity and custom-design Intelligence gates do not charge resources", () => {
  const state = libraryState();
  const mage = state.heroes[0];
  const before = [state.gold, state.stone];
  mage.spellbook = [{ id: "known-a" }, { id: "known-b" }];
  expect(createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0 }))
    .toEqual({ ok: false, reason: "capacity", capacity: 2 });
  mage.spellbook = [];
  mage.level = 12;
  mage.stats.intelligence = 13;
  expect(createSpellBlueprint(state, { mageId: mage.id, mode: "custom", element: "fire", effect: "intensity", roll: () => 0 }))
    .toEqual({ ok: false, reason: "intelligence", requiredIntelligence: 14 });
  expect([state.gold, state.stone]).toEqual(before);
});

test("invalid mage or options are rejected without charging resources", () => {
  const state = libraryState();
  const before = [state.gold, state.stone];
  expect(createSpellBlueprint(state, { mageId: "missing", mode: "random" }).ok).toBe(false);
  expect(createSpellBlueprint(state, { mageId: state.heroes[0].id, mode: "random", element: "plasma" }).ok).toBe(false);
  expect([state.gold, state.stone]).toEqual(before);
});

test("a classless hero can discover and research a spell and stays out of battle while in the Library", () => {
  const state = createNewState();
  const hero = createHeroModel({ id: "classless-spell-creator", name: "Aster Vale" });
  hero.primaryAffinity = "fire";
  state.heroes = [hero, createHeroModel({ id: "backup", name: "Fenn Thornfield" })];
  state.buildings = { library: { level: 1, hp: 1000, maxHp: 1000, unlocked: true } };
  state.gold = 1000;
  state.stone = 500;
  ensureMageSpellData(hero);

  const found = createSpellBlueprint(state, { mageId: spellHeroId(hero), mode: "custom", element: "fire", effect: "intensity", roll: () => 0 });
  expect(found.ok).toBe(true);
  expect(found.blueprint.heroName).toBe("Aster Vale");
  expect(startSpellResearch(state, found.blueprint.id, 1).ok).toBe(true);
  expect(state.heroes).toHaveLength(1);
  expect(state.heroes).not.toContain(hero);
  expect(state.bench).toContain(hero);
  expect(heroIsBusy(state, spellHeroId(hero))).toBe(true);
  expect(swapHero(state, 0, 0)).toBe(false);
  expect(retireHero(state, 0)).toBe(false);
  const resourcesWhileBusy = [state.gold, state.stone];
  expect(createSpellBlueprint(state, { mageId: spellHeroId(hero), mode: "custom", element: "fire", effect: "area", roll: () => 0 }))
    .toEqual({ ok: false, reason: "hero" });
  expect([state.gold, state.stone]).toEqual(resourcesWhileBusy);

  advanceLibraryResearch(state, 3600);
  expect(hero.spellbook).toHaveLength(1);
  expect(heroIsBusy(state, spellHeroId(hero))).toBe(false);
});

test("a hero occupying the Academy is unavailable for spell creation and battle", () => {
  const state = libraryState();
  const hero = createHeroModel({ id: "academy-spell-creator", name: "Bryn Holloway" });
  hero.primaryAffinity = "fire";
  ensureMageSpellData(hero);
  state.academyHeroes = [hero];
  expect(heroIsBusy(state, spellHeroId(hero))).toBe(true);
  expect(createSpellBlueprint(state, { mageId: spellHeroId(hero), mode: "custom", element: "fire", effect: "area", roll: () => 0 }))
    .toEqual({ ok: false, reason: "hero" });
});

test("a Library researcher cannot be enrolled in the Academy at the same time", () => {
  const state = libraryState();
  const hero = state.heroes.shift();
  state.bench.push(hero);
  state.libraryResearch = { mageId: hero.id, remainingSeconds: 1800 };
  state.buildings.academy = { level: 1, hp: 1000, unlocked: true };
  expect(enrollAcademyHero(state, hero.id, "attack")).toBe(false);
  expect(state.bench).toContain(hero);
  expect(state.academyHeroes || []).not.toContain(hero);
});

test("a classless Academy student is out of the battle roster until recalled or training completes", () => {
  const state = createNewState();
  const hero = createHeroModel({ id: "academy-student", name: "Rhea Starling" });
  state.bench = [hero];
  state.buildings = { academy: { level: 1, hp: 1000, unlocked: true, activity: "Idle" } };
  const beforeAttack = hero.combat.stats.attack;

  expect(enrollAcademyHero(state, spellHeroId(hero), "attack")).toBe(true);
  expect(state.bench).toHaveLength(0);
  expect(heroIsBusy(state, spellHeroId(hero))).toBe(true);
  const training = state.academyTraining[0];
  training.durationMs = 1;
  training.startedAt = Date.now() - 5;
  advanceAcademyTraining(state, 0.1);
  expect(hero.combat.stats.attack).toBe(beforeAttack + 1);
  expect(heroIsBusy(state, spellHeroId(hero))).toBe(false);
  expect(state.bench).toContain(hero);
});

test("classless spellbooks and Library busy status survive profile normalization", () => {
  const state = createNewState();
  const hero = createHeroModel({ id: "saved-spell-creator", name: "Dara Mooncrest" });
  hero.spellbook = [{ id: "ember_bolt", element: "fire", requiredIntelligence: 10 }];
  hero.equippedSpells = ["ember_bolt"];
  state.heroes = [hero];
  state.libraryBlueprints = [{ id: "pending", mageId: spellHeroId(hero), name: "Pending Spell" }];
  state.libraryResearch = { mageId: spellHeroId(hero), blueprintId: "pending", remainingSeconds: 900 };
  state.buildings = { library: { level: 3, hp: 0, maxHp: 1200, unlocked: true, activity: "Damaged" } };

  const loaded = normalizeState(JSON.parse(JSON.stringify(state)));
  const loadedHero = loaded.bench.find((item) => spellHeroId(item) === spellHeroId(hero));
  expect(loaded.heroes.some((item) => spellHeroId(item) === spellHeroId(hero))).toBe(false);
  expect(loadedHero.spellbook).toEqual(hero.spellbook);
  expect(loadedHero.equippedSpells).toEqual(hero.equippedSpells);
  expect(loadedHero.primaryAffinity).toBeTruthy();
  expect(heroIsBusy(loaded, spellHeroId(loadedHero))).toBe(true);
  expect(loaded.buildings.library).toMatchObject({ level: 3, hp: 0, maxHp: 1200, unlocked: true });
  expect(loaded.libraryResearch).toMatchObject({ blueprintId: "pending", remainingSeconds: 900 });
});
