import { createHeroModel, normalizeClasslessHero, serializeGameState } from "./heroModel";
import { normalizeState } from "../context/GameProvider";
import { createNewState } from "./logic";

describe("classless profile persistence adapter", () => {
  test("round trips identity, appearance, combat and progression", () => {
    const hero = createHeroModel({ id: "stable-id", name: "Aster", appearanceId: "look-7" });
    hero.combat.hp = 217;
    hero.progression = { level: 3, xp: 42, ap: 2, sp: 1, ownedNodeIds: ["node-a"] };
    const state = normalizeState({ ...createNewState(), heroes: [hero] });
    const saved = serializeGameState(state);
    const loaded = normalizeState(JSON.parse(JSON.stringify(saved))).heroes[0];
    expect(loaded.identity).toEqual(hero.identity);
    expect(loaded.appearance).toEqual(hero.appearance);
    expect(loaded.combat).toEqual(hero.combat);
    expect(loaded.progression).toEqual(hero.progression);
    expect(loaded.cls).toBeUndefined();
  });

  test("migrates an old class record while retaining its complete historical snapshot", () => {
    const oldHero = { id: "old-mage-1", key: "mage", cls: "mage", name: "Iona", level: 4, xp: 50,
      ap: 2, sp: 1, hp: 180, maxHp: 320, stats: { attack: 8, defense: 6, agility: 9, intelligence: 18 },
      perks: ["Firestorm (AoE)"], equipment: { PrimaryWeapon: { id: "staff-1", slot: "PrimaryWeapon", stats: { attack: 4 } } },
      abilityCooldowns: { mage_mend_ability: 3 } };
    const source = { ...createNewState(), heroes: [oldHero], bench: [], academyHeroes: [] };
    const before = JSON.parse(JSON.stringify(oldHero));
    const result = normalizeState(source);
    const migrated = result.heroes[0];
    expect(migrated.cls).toBeUndefined();
    expect(migrated.identity).toMatchObject({ id: "old-mage-1", name: "Iona" });
    expect(migrated.progression).toMatchObject({ level: 4, xp: 50, ap: 2, sp: 1 });
    expect(migrated.combat.stats).toMatchObject({ attack: 8, intelligence: 18, endurance: 0 });
    expect(migrated.equipment).toEqual(oldHero.equipment);
    expect(migrated.perks).toContain("mage_firestorm");
    expect(migrated.legacyClassRecord).toEqual(before);
    expect(source.heroes[0]).toEqual(before);
    const reloaded = normalizeState(JSON.parse(JSON.stringify(result))).heroes[0];
    expect(reloaded.legacyClassRecord).toEqual(before);
    expect(reloaded.progression.ap).toBe(2);
  });

  test.each(["knight", "rouge", "archer", "warrior", "rogue"])("migrates legacy %s identity to the shared model", (legacyClass) => {
    const oldHero = { id: `legacy-${legacyClass}`, cls: legacyClass, class: legacyClass,
      name: "Bryn", level: 3, xp: 18, hp: 200, maxHp: 300,
      stats: { attack: 13, defense: 12, agility: 11, intelligence: 14 }, equipment: {}, perks: [] };
    const result = normalizeState({ ...createNewState(), heroes: [oldHero], bench: [], academyHeroes: [] });
    expect(result.heroes[0]).not.toHaveProperty("cls");
    expect(result.heroes[0].legacyClassRecord).toMatchObject({ cls: legacyClass, class: legacyClass });
    expect(result.heroes[0].identity).toMatchObject({ id: `legacy-${legacyClass}`, name: "Bryn" });
    expect(result.heroes[0].progression.level).toBe(3);
  });

  test.each([["class", "mage"], ["key", "warrior"]])("migrates legacy records stored under %s", (field, legacyClass) => {
    const oldHero = { id: `field-${legacyClass}`, [field]: legacyClass, name: "Eira", level: 2,
      hp: 120, maxHp: 260, stats: { attack: 11, defense: 10, agility: 10, intelligence: 12 } };
    const result = normalizeState({ ...createNewState(), heroes: [oldHero], bench: [], academyHeroes: [] });
    expect(result.heroes[0].cls).toBeUndefined();
    expect(result.heroes[0].legacyClassRecord[field]).toBe(legacyClass);
    expect(result.heroes[0].identity).toMatchObject({ id: oldHero.id, name: "Eira" });
  });

  test("repairs malformed optional classless values and tolerates unknown fields", () => {
    const result = normalizeClasslessHero({ identity: { id: "x" }, combat: { hp: "bad", stats: { attack: null } }, progression: { ownedNodeIds: "bad" }, custom: { flag: true } });
    expect(result.identity.name).toBe("Hero");
    expect(result.combat.hp).toBe(300);
    expect(result.combat.stats.attack).toBe(10);
    expect(result.progression.ownedNodeIds).toEqual([]);
    expect(result.custom).toEqual({ flag: true });
    expect(result.cls).toBeUndefined();
  });

  test("normalization and serialization failures leave source objects untouched", () => {
    const state = { wave: 1, heroes: [{ identity: { name: "kept" }, combat: { hp: 12 }, marker: "unchanged" }] };
    const snapshot = JSON.parse(JSON.stringify(state));
    expect(() => normalizeState(state)).not.toThrow();
    expect(state).toEqual(snapshot);
    const malformed = { wave: 1, heroes: [] };
    malformed.unserializable = malformed;
    expect(() => normalizeState(malformed)).toThrow();
    expect(malformed.heroes).toEqual([]);
    expect(malformed.unserializable).toBe(malformed);
    const cyclic = { wave: 1 };
    cyclic.self = cyclic;
    expect(() => serializeGameState(cyclic)).toThrow();
    expect(cyclic.self).toBe(cyclic);
  });

  test("retains disposable new-game economy, castle and profile structure", () => {
    const fresh = createNewState();
    fresh.heroes.push(createHeroModel({ id: "disposable", name: "No Class" }));
    const normalized = normalizeState(fresh);
    expect(normalized.gold).toBe(fresh.gold);
    expect(normalized.castleHp).toBe(fresh.castleHp);
    expect(normalized.castleMaxHp).toBe(fresh.castleMaxHp);
    expect(normalized.wave).toBe(1);
    expect(normalized.heroes[0].identity.id).toBe("disposable");
    expect(normalized.needsSquad).toBe(true);
    expect(fresh.heroes[0].cls).toBeUndefined();
  });
});
