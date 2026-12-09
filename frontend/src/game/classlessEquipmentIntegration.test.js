import { createHeroModel, normalizeClasslessHero, serializeGameState } from "./heroModel";
import { createNewState, equipHeroEquipment, unequipHeroEquipment, equipHeroItem, unequipHeroItem, heroDerived, reviveHero } from "./logic";
import { createEquipmentItem, secondaryTypeMatchesHero } from "./equipment";
import { Engine } from "./engine";
import { allocateClasslessStat } from "./classlessProgression";
import { waveClearRecoveryAmount } from "./battleCompletion";
import { normalizeState } from "../context/GameProvider";
import { runEquipmentCounterfactuals } from "./fullProgressionSimulation";
import { paidRevivalCost, RECOVERY } from "./config";

function item(slot, scenario = 1) {
  return { ...createEquipmentItem(scenario, slot, () => 0, "test"), id: `test-${slot}-${scenario}` };
}

function stateWith(hero, items = []) {
  const state = createNewState();
  state.heroes = [hero];
  state.vault = [...items];
  return state;
}

function engineFor(hero) {
  return new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
}

function target(runtime) {
  return { name: "same target", type: "targetDummy", hp: 500, maxHp: 500,
    x: runtime.x + 100, y: runtime.y, speed: 0, lane: -1, floats: true, dmgBy: {}, affinities: {} };
}

describe("classless production equipment integration", () => {
  test("secondary item variants are compatible with every hero identity", () => {
    const identities = ["knight", "rouge", "mage", "archer", undefined].map((cls) => ({ cls }));
    for (const hero of identities) {
      for (const secondaryType of ["Shield", "SecondDagger", "Wand", "Arrows"]) {
        expect(secondaryTypeMatchesHero(hero, { slot: "SecondaryWeapon", secondaryType })).toBe(true);
      }
    }
  });

  test("paired production combat: a weapon adds its catalog Attack to real damage", () => {
    const baseline = createHeroModel({ id: "paired-weapon" });
    const equipped = createHeroModel({ id: "paired-weapon" });
    const bareEngine = engineFor(baseline);
    const gearedState = stateWith(equipped, [item("PrimaryWeapon")]);
    expect(equipHeroItem(gearedState, 0, "test-PrimaryWeapon-1")).toBe(true);
    const gearedEngine = engineFor(equipped);
    const bareTarget = target(bareEngine.heroes[0]);
    const gearedTarget = target(gearedEngine.heroes[0]);
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    for (const [engine, runtime, enemy] of [[bareEngine, bareEngine.heroes[0], bareTarget], [gearedEngine, gearedEngine.heroes[0], gearedTarget]]) {
      engine.active = [enemy];
      engine._fire("H0", runtime, enemy, runtime.d, true);
      engine._applyHit(engine.projectiles[0]);
    }
    random.mockRestore();
    expect(bareTarget.dmgBy.H0).toBe(16);
    expect(gearedTarget.dmgBy.H0).toBe(18);
    expect(gearedTarget.dmgBy.H0 - bareTarget.dmgBy.H0).toBe(2);
  });

  test("armor reduces real incoming classless damage using the shared defense formula", () => {
    const hero = createHeroModel({ id: "armor" });
    const state = stateWith(hero, [item("Chest")]);
    expect(equipHeroItem(state, 0, "test-Chest-1")).toBe(true);
    const engine = engineFor(hero);
    expect(engine.heroes[0].d.defense).toBe(12);
    expect(engine._classlessReducedDamage(engine.heroes[0], 100)).toBeCloseTo(100 * 100 / 112);
    expect(engine._classlessReducedDamage(engine.heroes[0], 100)).toBeLessThan(100 * 100 / 110);
  });

  test("HP equipment adds catalog max HP without healing on equip and clamps on removal", () => {
    const hero = createHeroModel({ id: "hp-gear" });
    hero.combat.hp = 250;
    const state = stateWith(hero, [item("Legs")]);
    expect(equipHeroItem(state, 0, "test-Legs-1")).toBe(true);
    expect(engineFor(hero).heroes[0].d.maxHp).toBe(305);
    expect(hero.combat.hp).toBe(250);
    expect(unequipHeroItem(state, 0, "Legs")).toBe(true);
    expect(hero.combat.hp).toBe(250);
    hero.combat.hp = 301;
    state.vault.push(item("Legs"));
    const replacement = state.vault[state.vault.length - 1];
    expect(equipHeroItem(state, 0, replacement.id)).toBe(true);
    expect(unequipHeroItem(state, 0, "Legs")).toBe(true);
    expect(hero.combat.hp).toBe(300);
  });

  test("accessory critical bonuses use the catalog percentage-point definition", () => {
    const hero = createHeroModel({ id: "accessory" });
    const state = stateWith(hero, [item("Ring1")]);
    expect(equipHeroItem(state, 0, "test-Ring1-1")).toBe(true);
    const engine = engineFor(hero);
    expect(engine.heroes[0].d.critMult).toBeCloseTo(1.55);
    const enemy = target(engine.heroes[0]);
    engine.active = [enemy];
    engine._applyHit({ sourceId: "H0", heroIndex: 0, target: enemy, dmg: 16, guaranteedCrit: true, classless: true, damageCategory: "weapon" });
    expect(enemy.dmgBy.H0).toBeCloseTo(16 * 1.55);
  });

  test("replacement, unequip and repeated derivation do not retain or double item bonuses", () => {
    const hero = createHeroModel({ id: "replace" });
    const first = item("PrimaryWeapon", 1);
    const second = item("PrimaryWeapon", 2);
    const state = stateWith(hero, [first, second]);
    expect(equipHeroItem(state, 0, first.id)).toBe(true);
    expect(engineFor(hero).heroes[0].d.attack).toBe(18);
    expect(equipHeroItem(state, 0, second.id)).toBe(true);
    expect(engineFor(hero).heroes[0].d.attack).toBe(21);
    expect(engineFor(hero).heroes[0].d.attack).toBe(21);
    expect(hero.combat.stats.attack).toBe(10);
    expect(unequipHeroItem(state, 0, "PrimaryWeapon")).toBe(true);
    expect(engineFor(hero).heroes[0].d.attack).toBe(16);
  });

  test("equipment and perks combine once in the production classless strike pipeline", () => {
    const hero = createHeroModel({ id: "gear-perk" });
    hero.progression.ownedNodeIds = ["V1"];
    const state = stateWith(hero, [item("PrimaryWeapon")]);
    expect(equipHeroItem(state, 0, "test-PrimaryWeapon-1")).toBe(true);
    const engine = engineFor(hero);
    const enemy = target(engine.heroes[0]);
    engine.active = [enemy];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    engine._fire("H0", engine.heroes[0], enemy, engine.heroes[0].d, true);
    engine._applyHit(engine.projectiles[0]);
    random.mockRestore();
    // (16 base + 2 catalog Attack) x 1.08 V1; the production attack pipeline applies both once.
    expect(enemy.dmgBy.H0).toBeCloseTo(19.44);
    expect(engine.heroes[0].d.attack).toBe(18);
  });

  test("equipped stats and Endurance remain separate and affect clear recovery once", () => {
    const hero = createHeroModel({ id: "stats-endurance-gear" });
    hero.combat.stats.attack += 2;
    hero.combat.stats.endurance = 10;
    hero.combat.hp = 100;
    const gear = item("Legs");
    hero.equipment = { Legs: gear };
    expect(engineFor(hero).heroes[0].d).toMatchObject({ attack: 18, endurance: 10, maxHp: 305 });
    // 50% base recovery + capped 10% endurance bonus, using equipped max HP.
    expect(waveClearRecoveryAmount(hero, 205)).toBeCloseTo(112.75);
    expect(hero.combat.stats.attack).toBe(12);
  });

  test("paid revival retains equipment and derives revival HP from equipped max HP", () => {
    const hero = createHeroModel({ id: "revive-with-gear" });
    hero.combat.hp = 0;
    hero.equipment = { Legs: item("Legs") };
    const state = stateWith(hero);
    state.gold = 300;
    expect(reviveHero(state, hero)).toBe(true);
    expect(hero.equipment.Legs.id).toBe("test-Legs-1");
    expect(hero.combat.hp).toBe(Math.round(305 * (RECOVERY.reviveHpPercent / 100)));
    expect(state.gold).toBe(300 - paidRevivalCost(hero.progression.level));
  });

  test("Endurance defaults, allocation, persistence and wave-clear recovery are connected", () => {
    const hero = createHeroModel({ id: "endurance" });
    expect(hero.combat.stats.endurance).toBe(0);
    expect(waveClearRecoveryAmount(hero, 100)).toBe(50);
    hero.progression.sp = 1;
    const allocated = allocateClasslessStat(hero, "endurance");
    expect(allocated.ok).toBe(true);
    expect(allocated.hero.combat.stats.endurance).toBe(1);
    expect(waveClearRecoveryAmount(allocated.hero, 100)).toBe(50.5);
    expect(engineFor(allocated.hero).heroes[0].d.endurance).toBe(1);
    const normalized = normalizeClasslessHero(allocated.hero);
    expect(normalized.combat.stats.endurance).toBe(1);
    expect(waveClearRecoveryAmount(normalized, 100)).toBe(50.5);
  });

  test("equipped bonuses survive profile normalization and serialize/reload", () => {
    const hero = createHeroModel({ id: "persist-gear" });
    hero.combat.stats.endurance = 4;
    const state = stateWith(hero, [item("PrimaryWeapon"), item("Ring1"), item("Legs")]);
    for (const gear of [...state.vault]) expect(equipHeroItem(state, 0, gear.id)).toBe(true);
    const normalized = normalizeState(state);
    const reloaded = normalizeState(JSON.parse(JSON.stringify(serializeGameState(normalized))));
    expect(reloaded.heroes[0].equipment).toEqual(hero.equipment);
    expect(engineFor(reloaded.heroes[0]).heroes[0].d).toMatchObject({ attack: 18, defense: 11, maxHp: 305, critMult: 1.56 });
    expect(reloaded.heroes[0].combat.stats.endurance).toBe(4);
    expect(reloaded.heroes[0].combat.stats.attack).toBe(10);
  });

  test("equipment can be equipped to and removed from a bench hero by stable identity", () => {
    const active = createHeroModel({ id: "active-gear-target", name: "Active" });
    const reserve = createHeroModel({ id: "bench-gear-target", name: "Reserve" });
    const gear = item("Legs", 2);
    const state = createNewState();
    state.heroes = [active];
    state.bench = [reserve];
    state.vault = [gear];

    expect(equipHeroEquipment(state, reserve.identity.id, gear.id)).toBe(true);
    expect(reserve.equipment.Legs).toEqual(gear);
    expect(state.vault).toHaveLength(0);
    expect(unequipHeroEquipment(state, reserve.identity.id, "Legs")).toBe(true);
    expect(reserve.equipment.Legs).toBeUndefined();
    expect(state.vault).toEqual([gear]);
  });

  test("legacy class equipment-derived behavior remains unchanged", () => {
    const legacy = createNewState(["knight"]).heroes[0];
    legacy.equipment.PrimaryWeapon = item("PrimaryWeapon");
    expect(heroDerived(legacy).attack).toBe(legacy.level + legacy.stats.attack + 2);
    expect(heroDerived(legacy).gear.attack).toBe(2);
  });

  test("simulator exposes isolated equipment counterfactuals through production derivation", () => {
    const results = runEquipmentCounterfactuals(42);
    const byName = Object.fromEntries(results.map((entry) => [entry.configuration, entry]));
    expect(results).toHaveLength(5);
    expect(byName["weapon-only"].attack).toBe(byName["no-equipment"].attack + 2);
    expect(byName["armor-only"].damageFrom100).toBeLessThan(byName["no-equipment"].damageFrom100);
    expect(byName["weapon-and-armor"].attack).toBe(byName["weapon-only"].attack);
    expect(byName["full-available-equipment"].maxHp).toBeGreaterThan(byName["no-equipment"].maxHp);
    expect(byName["full-available-equipment"].storedBaseStats.attack).toBe(10);
  });
});
