import { createEquipmentItem, EQUIPMENT_CATALOG, EQUIPMENT_TEMPERING, equipmentTemperingCost, temperEquipment,
  aggregateEquipmentStats, temperedEquipmentStats, sellItem, addEquipmentReward } from "./equipment";
import { createHeroModel, serializeGameState } from "./heroModel";
import { createNewState, equipHeroItem, unequipHeroItem } from "./logic";
import { Engine } from "./engine";
import { normalizeState } from "../context/GameProvider";
import { classlessEquipmentDerived } from "./classlessCombatEffects";

function gear(rarity, slot = "PrimaryWeapon", id = `gear-${rarity}-${slot}`) {
  return { ...createEquipmentItem(Number(rarity.slice(1)), slot, () => 0.2, "test"), id };
}

function equippedState(item) {
  const state = createNewState();
  const hero = createHeroModel({ id: "tempering-test" });
  state.heroes = [hero];
  state.vault = [item];
  return { state, hero };
}

describe("equipment tempering", () => {
  test.each(Object.entries(EQUIPMENT_TEMPERING.costs))("rarity %s charges each approved temper cost and scales original stats", (rarity, costs) => {
    const item = gear(rarity);
    const original = { ...item.stats };
    const state = createNewState();
    state.vault = [item];
    state.gold = 50000;
    state.metal = 5000;

    for (let level = 1; level <= 2; level++) {
      const cost = equipmentTemperingCost(item);
      expect(cost).toEqual(costs[level - 1]);
      expect(temperEquipment(state, item.id)).toBe(true);
      expect(item.temperingLevel).toBe(level);
      expect(item.stats).toEqual(original);
      expect(aggregateEquipmentStats({ PrimaryWeapon: item }).attack).toBeCloseTo((original.attack || 0) * (1 + 0.1 * level));
      expect(state.gold).toBe(50000 - costs.slice(0, level).reduce((sum, entry) => sum + entry.gold, 0));
      expect(state.metal).toBe(5000 - costs.slice(0, level).reduce((sum, entry) => sum + entry.metal, 0));
    }
    expect(equipmentTemperingCost(item)).toBeNull();
  });

  test.each(Object.keys(EQUIPMENT_CATALOG))("rarity %s scales all positive catalog stats, including armor, HP and accessories", (rarity) => {
    for (const slot of Object.keys(EQUIPMENT_CATALOG[rarity])) {
      const item = gear(rarity, slot);
      item.temperingLevel = 2;
      expect(temperedEquipmentStats(item)).toEqual(Object.fromEntries(Object.entries(EQUIPMENT_CATALOG[rarity][slot])
        .map(([key, value]) => [key, value * 1.2])));
      expect(item.stats).toEqual(EQUIPMENT_CATALOG[rarity][slot]);
    }
  });

  test("insufficient Gold or Metal leaves resources and item unchanged", () => {
    const item = gear("E3");
    const state = createNewState();
    state.vault = [item];
    state.gold = 499;
    state.metal = 1000;
    expect(temperEquipment(state, item.id)).toBe(false);
    expect(item.temperingLevel).toBeUndefined();
    expect([state.gold, state.metal]).toEqual([499, 1000]);

    state.gold = 1000;
    state.metal = 24;
    expect(temperEquipment(state, item.id)).toBe(false);
    expect(item.temperingLevel).toBeUndefined();
    expect([state.gold, state.metal]).toEqual([1000, 24]);
  });

  test("maximum level, repeated requests, duplicate ownership, and forged catalog stats are rejected", () => {
    const item = gear("E1");
    const state = createNewState();
    state.vault = [item];
    state.gold = 1000;
    state.metal = 1000;
    expect(temperEquipment(state, item.id)).toBe(true);
    expect(temperEquipment(state, item.id)).toBe(true);
    const resourcesAtCap = [state.gold, state.metal];
    expect(temperEquipment(state, item.id)).toBe(false);
    expect(temperEquipment(state, item.id)).toBe(false);
    expect(item.temperingLevel).toBe(2);
    expect([state.gold, state.metal]).toEqual(resourcesAtCap);

    const duplicate = gear("E1", "Chest", "duplicate");
    state.vault.push(duplicate, { ...duplicate });
    expect(temperEquipment(state, duplicate.id)).toBe(false);
    const forged = gear("E2", "Legs", "forged");
    forged.stats.maxHP = -999;
    state.vault.push(forged);
    expect(temperEquipment(state, forged.id)).toBe(false);
    expect(forged.temperingLevel).toBeUndefined();

    const manipulatedPrice = gear("E1", "Chest", "manipulated-price");
    manipulatedPrice.sellValue = -10000;
    manipulatedPrice.buyPrice = -10000;
    state.vault.push(manipulatedPrice);
    const expectedCost = equipmentTemperingCost(manipulatedPrice);
    const before = [state.gold, state.metal];
    expect(temperEquipment(state, manipulatedPrice.id)).toBe(true);
    expect([state.gold, state.metal]).toEqual([before[0] - expectedCost.gold, before[1] - expectedCost.metal]);
    expect(manipulatedPrice.sellValue).toBe(-10000);
  });

  test("tempered items survive equip, replacement, unequip and profile reload", () => {
    const first = gear("E1", "PrimaryWeapon", "tempered-first");
    const second = gear("E2", "PrimaryWeapon", "tempered-second");
    const { state, hero } = equippedState(first);
    state.vault.push(second);
    state.gold = 10000;
    state.metal = 1000;
    expect(temperEquipment(state, first.id)).toBe(true);
    expect(equipHeroItem(state, 0, first.id)).toBe(true);
    expect(hero.equipment.PrimaryWeapon.temperingLevel).toBe(1);
    expect(temperEquipment(state, first.id)).toBe(true);
    expect(temperEquipment(state, second.id)).toBe(true);
    expect(equipHeroItem(state, 0, second.id)).toBe(true);
    expect(state.vault.find((entry) => entry.id === first.id).temperingLevel).toBe(2);
    expect(unequipHeroItem(state, 0, "PrimaryWeapon")).toBe(true);
    expect(state.vault.find((entry) => entry.id === second.id).temperingLevel).toBe(1);
    expect(equipHeroItem(state, 0, second.id)).toBe(true);

    const normalized = normalizeState(state);
    const restored = normalizeState(JSON.parse(JSON.stringify(serializeGameState(normalized))));
    expect(restored.vault.find((entry) => entry.id === first.id).temperingLevel).toBe(2);
    expect(restored.heroes[0].equipment.PrimaryWeapon.temperingLevel).toBe(1);
    expect(aggregateEquipmentStats({ PrimaryWeapon: restored.vault.find((entry) => entry.id === first.id) }).attack).toBeCloseTo(2.4);
  });

  test("tempered weapon improves Engine combat with the V1 passive applied once", () => {
    const item = gear("E1");
    const { state, hero } = equippedState(item);
    state.gold = 1000;
    state.metal = 1000;
    hero.progression.ownedNodeIds = ["V1"];
    expect(temperEquipment(state, item.id)).toBe(true);
    expect(temperEquipment(state, item.id)).toBe(true);
    expect(equipHeroItem(state, 0, item.id)).toBe(true);
    const engine = new Engine({ getContext: () => null }, state, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    const target = { name: "temper target", type: "targetDummy", hp: 1000, maxHp: 1000,
      x: runtimeHero.x + 100, y: runtimeHero.y, speed: 0, lane: -1, floats: true, dmgBy: {}, affinities: {} };
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    engine._fire("H0", runtimeHero, target, runtimeHero.d, true);
    engine._applyHit(engine.projectiles[0]);
    random.mockRestore();

    expect(runtimeHero.d.attack).toBeCloseTo(18.4);
    expect(target.dmgBy.H0).toBeCloseTo(18.4 * 1.08);
  });

  test("tempered armor and HP bonuses combine once with the existing W1 max-HP perk", () => {
    const item = gear("E1", "Legs", "tempered-legs");
    const { state, hero } = equippedState(item);
    hero.progression.ownedNodeIds = ["W1"];
    state.gold = 1000;
    state.metal = 1000;
    expect(temperEquipment(state, item.id)).toBe(true);
    expect(temperEquipment(state, item.id)).toBe(true);
    expect(equipHeroItem(state, 0, item.id)).toBe(true);
    expect(classlessEquipmentDerived(hero)).toMatchObject({ defense: 11.2, maxHp: 330 });
    expect(hero.equipment.Legs.stats).toEqual({ defense: 1, maxHP: 5 });
  });

  test("tempering does not raise the item's resale value", () => {
    const item = gear("E2", "Ring1", "temper-resale");
    const state = createNewState();
    state.vault = [item];
    state.gold = 1000;
    state.metal = 1000;
    expect(temperEquipment(state, item.id)).toBe(true);
    expect(item.sellValue).toBe(80);
    expect(sellItem(state, item.id)).toBe(true);
    expect(state.gold).toBe(1000 - 160 + 80);
  });

  test("boss defeat grants one valid guaranteed equipment reward and rejects duplicate inventory ids", () => {
    const state = createNewState();
    state.wave = 5;
    const engine = new Engine({ getContext: () => null }, state, { enemies: [], total: 1 });
    const boss = { id: 500, type: "demon", name: "Three-Headed Demon", tier: "boss", boss: true,
      hp: 1, maxHp: 1, damage: 1, x: 100, y: 100, color: "#f00", affinities: {}, dmgBy: { H0: 10 } };
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    engine._killEnemy(boss, "H0", true);
    random.mockRestore();

    expect(state.vault).toHaveLength(1);
    expect(state.vault[0]).toMatchObject({ rarity: "E3", source: "enemy:demon" });
    expect(addEquipmentReward(state, { ...state.vault[0] })).toBe(false);
    expect(state.vault).toHaveLength(1);
  });
});
