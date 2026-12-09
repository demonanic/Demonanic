import { createHeroModel, HERO_BASELINE } from "./heroModel";
import { createNewState } from "./logic";
import * as C from "./config";
import { Engine } from "./engine";
import { combatVfxAssetId } from "./combatVfx";

function makeEngine(options = {}) {
  const sim = createNewState();
  sim.heroes = [createHeroModel({ id: "shared-hero", name: "Aster" })];
  const onEnd = jest.fn();
  const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 100 }, { onEnd, ...options });
  return { sim, engine, onEnd, hero: engine.heroes[0] };
}

function enemy(name, x, y, overrides = {}) {
  return { name, type: "targetDummy", hp: 500, maxHp: 500, x, y, speed: 0, lane: -1, floats: true, dmgBy: {}, affinities: {}, ...overrides };
}

describe("bounded classless combat adapter", () => {
  test("uses the approved shared profile without a legacy class or resource pool", () => {
    const { engine, hero } = makeEngine();
    expect(hero.ref.cls).toBeUndefined();
    expect(hero.d).toMatchObject({ maxHp: 300, attack: 16, range: 220, rangeMode: "midline", rate: 1.05, movementSpeed: 155, defense: 10, agility: 10, critChance: 0.05, critMult: 1.5, dodge: 0.05, damageType: null });
    expect(hero.mana).toBe(90);
    expect(engine.getRangedTargetStatus(0)).toMatchObject({ heroName: "Aster", range: 220 });
  });

  test("basic direct weapon hits deal 16 neutral damage and use the baseline interval", () => {
    const { engine, hero } = makeEngine();
    const target = enemy("Neutral", hero.x + 100, hero.y, {
      affinities: { archer_ranged: "immune", knight_melee: "immune", arcane: "immune" },
    });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    engine._fire("H0", hero, target, hero.d, true);
    engine._applyHit(engine.projectiles[0]);
    expect(target.hp).toBe(484);
    expect(target.dmgBy.H0).toBe(16);

    engine.projectiles = [];
    engine.update(0.01);
    expect(engine.projectiles).toHaveLength(1);
    engine.update(1.03);
    expect(engine.projectiles).toHaveLength(0);
    engine.update(0.03);
    expect(engine.projectiles).toHaveLength(1);
    random.mockRestore();
  });

  test("classless auto targeting switches promptly to closer or urgent threats without jitter", () => {
    const { engine, hero } = makeEngine();
    const current = enemy("current", hero.x + 180, hero.y + 20);
    const closer = enemy("closer", hero.x + 40, hero.y + 10);
    engine.active = [current, closer];
    hero.currentTarget = current;

    expect(engine._selectTarget(hero)).toBe(closer);

    const advancing = enemy("advancing", hero.x + 160, hero.y + 110);
    engine.active = [current, advancing];
    hero.currentTarget = current;
    expect(engine._selectTarget(hero)).toBe(advancing);

    const slightlyCloser = enemy("slightly closer", hero.x + 145, hero.y + 20);
    engine.active = [current, slightlyCloser];
    hero.currentTarget = current;
    expect(engine._selectTarget(hero)).toBe(current);
  });

  test("classless midline auto heroes close on nearby enemies and stop at weapon range", () => {
    const { engine, hero } = makeEngine();
    const target = enemy("approaching threat", hero.x + 280, hero.y, { hp: 1000, maxHp: 1000 });
    engine.active = [target];
    const startX = hero.x;

    engine.update(0.5);

    expect(hero.x).toBeGreaterThan(startX);
    expect(Math.hypot(target.x - hero.x, target.y - hero.y)).toBeLessThanOrEqual(hero.d.range);

    engine.update(0.01);
    expect(engine.projectiles).toHaveLength(1);
  });

  test("full auto uses Shared Strike and an equipped spell when each is ready", () => {
    const { engine, hero } = makeEngine();
    hero.model.autonomy = { mode: "full" };
    hero.model.spellbook = [{ id: "auto-spark", name: "Auto Spark", element: "fire", manaCost: 10, strength: 1, effect: "direct" }];
    hero.model.equippedSpells = ["auto-spark"];
    const target = enemy("full-auto target", hero.x + 100, hero.y, { hp: 1000, maxHp: 1000 });
    engine.active = [target];
    expect(hero.model.autonomy.mode).toBe("full");
    expect(engine.getHeroAbilityStatus(0)[0].available).toBe(true);
    engine.update(0.01);
    expect(hero.abilityCooldowns.knight_shield_bash).toBeGreaterThan(0);
    expect(target.hp).toBeLessThan(1000);

    for (const ability of engine.getHeroAbilityStatus(0)) {
      if (ability.id !== "shared_strike") hero.abilityCooldowns[ability.id] = 100;
    }
    engine.update(0.01);
    expect(hero.abilityCooldowns.shared_strike).toBeGreaterThan(0);
    hero.abilityCooldowns.shared_strike = 5;
    engine.update(0.01);
    expect(hero.spellCooldowns["auto-spark"]).toBeGreaterThan(0);
  });

  test("allocated Attack and Agility feed classless damage and evasion derivation", () => {
    const allocated = createHeroModel({ id: "allocated" });
    allocated.combat.stats.attack = 11;
    allocated.combat.stats.agility = 12;
    const refreshed = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [allocated] }, { enemies: [], total: 1 });
    expect(refreshed.heroes[0].d.attack).toBe(17);
    expect(refreshed.heroes[0].d.dodge).toBeCloseTo(0.06);
  });

  test("equipped classless gear affects battle stats exactly once", () => {
    const hero = createHeroModel({ id: "equipped-classless" });
    hero.equipment = {
      PrimaryWeapon: { id: "sword", slot: "PrimaryWeapon", stats: { attack: 2, critChance: 3, critDamage: 5 } },
      Chest: { id: "chest", slot: "Chest", stats: { defense: 5, maxHP: 10 } },
      Boots: { id: "boots", slot: "Boots", stats: { agility: 2 } },
    };
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });

    expect(engine.heroes[0].d).toMatchObject({ attack: 18, maxHp: 310, defense: 15, agility: 12, dodge: 0.06, critChance: 0.08, critMult: 1.55 });
    expect(hero.combat.stats).toEqual({ attack: 10, defense: 10, agility: 10, intelligence: 10, endurance: 0 });
    const secondEngine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    expect(secondEngine.heroes[0].d.attack).toBe(18);
    expect(secondEngine.heroes[0].d.maxHp).toBe(310);
  });

  test("implemented universal passive nodes change hits, crits, attack speed, and Shared Strike cooldown", () => {
    const hero = createHeroModel({ id: "passive-build" });
    hero.progression.ownedNodeIds = ["V1", "P1", "P2a", "S1", "T1", "F1"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    expect(engine.heroes[0].d.attack).toBe(16);
    expect(engine.heroes[0].d.rate).toBeCloseTo(1.05 / 1.05);
    expect(engine.heroes[0].d.critChance).toBeCloseTo(0.13);
    expect(engine.heroes[0].d.critMult).toBeCloseTo(1.85);
    expect(engine.getHeroAbilityStatus(0)[0].cooldownSeconds).toBeCloseTo(11.4);
    const target = enemy("training target", engine.heroes[0].x + 40, engine.heroes[0].y, { hp: 100, maxHp: 100 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    expect(engine._applyHit({ sourceId: "H0", target, dmg: 16, damageCategory: "weapon", classless: true, heroIndex: 0 })).toBe(true);
    expect(target.hp).toBeCloseTo(100 - 16 * 1.08);
    random.mockRestore();
  });

  test("conditional damage passives apply once through the shared direct-hit pipeline", () => {
    const hero = createHeroModel({ id: "conditional-build" });
    hero.progression.ownedNodeIds = ["V2", "V2a", "P2", "S3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const target = enemy("conditional target", engine.heroes[0].x + 30, engine.heroes[0].y, { hp: 1000, maxHp: 1000 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    const hit = () => engine._applyHit({ sourceId: "H0", heroIndex: 0, target, dmg: 16, classless: true, damageCategory: "weapon" });

    engine.time = 3;
    hit(); // first hit marks and receives Ambush; Momentum starts at zero
    expect(target.hp).toBeCloseTo(1000 - 16 * 1.25);
    engine.time = 3.1;
    hit(); // Follow-Through, Mark and one Momentum stack
    expect(target.hp).toBeCloseTo(1000 - 20 - 16 * (1 + 0.10 + 0.10 + 0.04));
    expect(target.classlessMarks[0].expiresAt).toBe(8);
    random.mockRestore();
  });

  test("control passives apply documented slow/root cadence and boss duration", () => {
    const hero = createHeroModel({ id: "control-build" });
    hero.progression.ownedNodeIds = ["T1", "T2", "N1", "N2"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const target = enemy("boss", engine.heroes[0].x + 30, engine.heroes[0].y, { boss: true });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    engine._applyHit({ sourceId: "H0", heroIndex: 0, target, dmg: 16, classless: true, damageCategory: "weapon" });
    expect(target.slowUntil).toBe(3);
    expect(target.slowMultiplier).toBeCloseTo(0.95);
    expect(target.attackSlowMultiplier).toBeCloseTo(0.95);
    expect(target.rootUntil).toBe(0.5);
    random.mockRestore();
  });

  test("Opening boosts allied hits through control and for four seconds after control expires", () => {
    const owner = createHeroModel({ id: "opening-owner" });
    owner.progression.ownedNodeIds = ["T1", "T2", "T3"];
    const ally = createHeroModel({ id: "opening-ally" });
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [owner, ally] }, { enemies: [], total: 1 });
    const target = enemy("controlled", engine.heroes[0].x + 20, engine.heroes[0].y, { hp: 1000, maxHp: 1000 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    expect(engine._applyHit({ sourceId: "H0", heroIndex: 0, target, dmg: 16,
      classless: true, damageCategory: "weapon" })).toBe(true);
    expect(target.classlessControlledUntilBy[0]).toBe(3);
    expect(engine.effects.some((effect) => effect.kind === "opening")).toBe(true);
    const beforeLingeringHit = target.hp;
    engine.time = 6.999;
    engine._applyHit({ sourceId: "H1", heroIndex: 1, target, dmg: 16,
      classless: true, damageCategory: "weapon" });
    expect(beforeLingeringHit - target.hp).toBeCloseTo(16 * 1.08);

    const beforeExpiredHit = target.hp;
    engine.time = 7;
    engine._applyHit({ sourceId: "H1", heroIndex: 1, target, dmg: 16,
      classless: true, damageCategory: "weapon" });
    expect(beforeExpiredHit - target.hp).toBeCloseTo(16);
    random.mockRestore();
  });

  test("Formation is a five-unit same-type aura and shares the 30% mitigation cap", () => {
    const recipient = createHeroModel({ id: "formation-recipient" });
    recipient.progression.ownedNodeIds = ["W1", "W2"];
    const firstOwner = createHeroModel({ id: "formation-owner-a" });
    firstOwner.progression.ownedNodeIds = ["T1", "T2a", "T3a"];
    const secondOwner = createHeroModel({ id: "formation-owner-b" });
    secondOwner.progression.ownedNodeIds = ["T1", "T2", "T3a"];
    const engine = new Engine({ getContext: () => null },
      { ...createNewState(), heroes: [recipient, firstOwner, secondOwner] }, { enemies: [], total: 1 });
    const [protectedHero, ownerA, ownerB] = engine.heroes;
    protectedHero.x = 100;
    ownerA.x = 105;
    ownerB.x = 96;

    expect(engine._classlessFormationReduction(protectedHero)).toBeCloseTo(0.05);
    expect(engine._classlessReducedDamage(protectedHero, 100))
      .toBeCloseTo(C.damageAfterDefense(100, protectedHero.d.defense) * 0.89);
    protectedHero.interposeUntil = 10;
    protectedHero.interposeReduction = 0.25;
    expect(engine._classlessReducedDamage(protectedHero, 100))
      .toBeCloseTo(C.damageAfterDefense(100, protectedHero.d.defense) * 0.70);

    ownerA.alive = false;
    ownerB.x = 105.01;
    expect(engine._classlessFormationReduction(protectedHero)).toBe(0);
  });

  test("Echo marks ability-hit targets independently, then credits its flat bonus to the owner", () => {
    const owner = createHeroModel({ id: "echo-owner" });
    owner.progression.ownedNodeIds = ["C1", "C2", "P1", "P2", "T1", "T2", "N1", "N2"];
    const ally = createHeroModel({ id: "echo-ally" });
    const engine = new Engine({ getContext: () => null },
      { ...createNewState(), heroes: [owner, ally] }, { enemies: [], total: 1 });
    const first = enemy("echo-first", engine.heroes[0].x + 20, engine.heroes[0].y, { hp: 1000, maxHp: 1000 });
    const second = enemy("echo-cooldown", engine.heroes[0].x + 30, engine.heroes[0].y, { hp: 1000, maxHp: 1000 });
    const third = enemy("echo-ready", engine.heroes[0].x + 40, engine.heroes[0].y, { hp: 1000, maxHp: 1000 });
    engine.active = [first, second, third];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    engine._applyHit({ sourceId: "H0", heroIndex: 0, target: first, dmg: 16,
      classless: true, ability: true, damageCategory: "weapon" });
    expect(first.classlessEchoMarks[0]).toEqual({ expiresAt: 4 });
    expect(engine.effects.some((effect) => effect.kind === "echo_mark")).toBe(true);
    expect(first.classlessMarks[0].expiresAt).toBe(5);
    expect(first.rootUntil).toBe(1.5);
    expect(first.classlessControlledUntilBy[0]).toBe(3);

    const beforeAllyHit = first.hp;
    engine._applyHit({ sourceId: "H1", heroIndex: 1, target: first, dmg: 16,
      classless: true, damageCategory: "weapon" });
    expect(beforeAllyHit - first.hp).toBeCloseTo(16 + 16 * 0.2);
    expect(first.dmgBy.H1).toBe(16);
    expect(first.dmgBy.H0).toBeCloseTo(16 + 16 * 0.2);
    expect(first.classlessEchoMarks).toBeUndefined();
    expect(engine.effects.some((effect) => effect.kind === "echo_hit")).toBe(true);
    expect(first.classlessMarks[0].expiresAt).toBe(5);
    expect(first.rootUntil).toBe(1.5);

    engine.time = 9;
    engine._applyHit({ sourceId: "H0", heroIndex: 0, target: second, dmg: 16,
      classless: true, ability: true, damageCategory: "weapon" });
    expect(second.classlessEchoMarks).toBeUndefined();
    engine.time = 10;
    engine._applyHit({ sourceId: "H0", heroIndex: 0, target: third, dmg: 16,
      classless: true, ability: true, damageCategory: "weapon" });
    expect(third.classlessEchoMarks[0]).toEqual({ expiresAt: 14 });
    engine.time = 14;
    const beforeExpiredEcho = third.hp;
    engine._applyHit({ sourceId: "H1", heroIndex: 1, target: third, dmg: 16,
      classless: true, damageCategory: "weapon" });
    expect(beforeExpiredEcho - third.hp).toBe(16);
    expect(third.classlessEchoMarks).toBeUndefined();
    random.mockRestore();
  });

  test("classless evasion perks do not evade area attacks", () => {
    const hero = createHeroModel({ id: "evasion-build" });
    hero.progression.ownedNodeIds = ["S1", "S2", "I1"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const runtime = engine.heroes[0];
    expect(engine._heroDodgeChance(runtime, true)).toBeCloseTo(runtime.d.dodge);
    expect(engine._heroDodgeChance(runtime, false)).toBeCloseTo(runtime.d.dodge + 0.16);
  });

  test("midline uses its explicit mode even below the legacy numeric threshold and holds position", () => {
    const { engine, hero } = makeEngine();
    hero.d.range = 120;
    const target = enemy("Inside", hero.x + 110, hero.y);
    engine.active = [target];
    expect(engine.setTargetSelection(0)).toBe(true);
    expect(engine.getRangedTargetStatus(0).targets[0].enemy).toBe(target);

    const start = { x: hero.x, y: hero.y };
    engine.active = [enemy("Outside", hero.x + 121, hero.y)];
    engine.update(0.5);
    expect(hero.x).toBeGreaterThan(start.x);
    expect(Math.hypot(engine.active[0].x - hero.x, engine.active[0].y - hero.y)).toBeLessThan(121);
    expect(hero.currentTarget).toBeNull();
  });

  test("Interpose protects the lowest-HP nearby ally for five seconds and respects shared mitigation cap", () => {
    const sim = createNewState();
    const caster = createHeroModel({ id: "interpose-caster" });
    caster.progression.ownedNodeIds = ["W3"];
    const firstAlly = createHeroModel({ id: "interpose-first" });
    firstAlly.progression.ownedNodeIds = ["W2"];
    firstAlly.combat.hp = 120;
    const secondAlly = createHeroModel({ id: "interpose-second" });
    secondAlly.combat.hp = 200;
    sim.heroes = [caster, firstAlly, secondAlly];
    const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 1 });

    const status = engine.getHeroAbilityStatus(0).find((ability) => ability.id === "W3");
    expect(status).toMatchObject({ available: true, cooldownSeconds: 24, resourceCost: 0, targetMode: null });
    const result = engine.useHeroAbility(0, "W3");
    expect(result).toMatchObject({ ok: true, abilityId: "W3", cooldownRemaining: 24 });
    expect(result.affectedTargets).toEqual([engine.heroes[1]]);
    expect(engine.heroes[1].interposeUntil).toBe(5);
    // W2 (6%) + Interpose (25%) exceeds the shared 30% cap and clamps there.
    expect(engine._classlessReducedDamage(engine.heroes[1], 100)).toBeCloseTo(100 * (100 / 110) * 0.7);
    expect(engine.useHeroAbility(0, "W3")).toMatchObject({ ok: false, reason: "cooldown" });
    engine.time = 5;
    expect(engine._classlessReducedDamage(engine.heroes[1], 100)).toBeCloseTo(100 * (100 / 110) * 0.94);
  });

  test("Interpose falls back to its caster when no other living ally is in range", () => {
    const sim = createNewState();
    const caster = createHeroModel({ id: "interpose-solo" });
    caster.progression.ownedNodeIds = ["W3"];
    const distantAlly = createHeroModel({ id: "interpose-distant" });
    sim.heroes = [caster, distantAlly];
    const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 1 });
    engine.heroes[1].x = engine.heroes[0].x + 151;

    const result = engine.useHeroAbility(0, "W3");
    expect(result.ok).toBe(true);
    expect(result.affectedTargets).toEqual([engine.heroes[0]]);
    expect(engine.heroes[0].interposeUntil).toBe(5);
  });

  test("Blood Price charges current HP only after a successful active use and buffs its damage", () => {
    const sim = createNewState();
    const model = createHeroModel({ id: "blood-price" });
    model.progression.ownedNodeIds = ["H2"];
    sim.heroes = [model];
    const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 1 });
    const hero = engine.heroes[0];
    const target = enemy("Blood Price target", hero.x + 30, hero.y, { hp: 1000, maxHp: 1000 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.99);

    expect(engine.useSharedStrike(0, target)).toBe(true);
    expect(target.hp).toBeCloseTo(1000 - 16 * 1.5 * 1.12);
    expect(hero.ref.hp).toBe(285);

    const beforeHp = hero.ref.hp;
    const beforeTargetHp = target.hp;
    hero.abilityCooldowns.shared_strike = 0;
    hero.ref.hp = 1.04;
    expect(engine.getHeroAbilityStatus(0)[0]).toMatchObject({ available: false, reason: "health_cost" });
    expect(engine.useSharedStrike(0, target)).toBe(false);
    expect(hero.ref.hp).toBe(1.04);
    expect(target.hp).toBe(beforeTargetHp);
    expect(engine.heroes[0].abilityCooldowns.shared_strike).toBe(0);
    expect(beforeHp).toBe(285);
    random.mockRestore();
  });

  test("Crimson Covenant doubles weapon lifesteal and permits one lethal save per 60 seconds", () => {
    const sim = createNewState();
    const model = createHeroModel({ id: "crimson-covenant" });
    model.progression.ownedNodeIds = ["H1", "H3"];
    sim.heroes = [model];
    const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 1 });
    const hero = engine.heroes[0];
    expect(engine.useHeroAbility(0, "H3")).toMatchObject({ ok: true, abilityId: "H3", cooldownRemaining: 30 });
    expect(hero.classlessCombatState.covenantUntil).toBe(6);
    hero.ref.hp = 299;
    const target = enemy("Covenant target", hero.x + 30, hero.y, { hp: 1000, maxHp: 1000 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.99);
    expect(engine._applyHit({ sourceId: "H0", heroIndex: 0, target, dmg: 16, classless: true, damageCategory: "weapon" })).toBe(true);
    expect(hero.ref.hp).toBeCloseTo(299 + 16 * 0.04);

    hero.ref.hp = 20;
    expect(engine._resolveClasslessHeroDamage(hero, 25)).toBe(25);
    expect(hero.ref.hp).toBe(1);
    expect(hero.classlessCombatState.survivalReadyAt).toBe(60);
    hero.ref.hp = 2;
    expect(engine._resolveClasslessHeroDamage(hero, 3)).toBe(3);
    expect(hero.ref.hp).toBe(0);
    expect(hero.alive).toBe(false);
    random.mockRestore();
  });

  test("explicit movement uses the approved 155 world units per second", () => {
    const { engine, hero } = makeEngine();
    const startX = hero.x;
    expect(engine.commandHeroMoveTo(0, startX + 40, hero.y)).toBe(true);
    engine.update(0.1);
    expect(hero.x - startX).toBeCloseTo(15.5, 5);
  });

  test("selects nearest valid target, retains it, and reacquires by stable active order", () => {
    const { engine, hero } = makeEngine();
    const firstSpawn = enemy("first", hero.x - 50, hero.y);
    const equalDistanceSecond = enemy("second", hero.x + 50, hero.y);
    engine.active = [firstSpawn, equalDistanceSecond];
    expect(engine._selectTarget(hero)).toBe(firstSpawn);

    const closerLater = enemy("closer", hero.x + 10, hero.y);
    engine.active.unshift(closerLater);
    expect(engine._selectTarget(hero)).toBe(closerLater);

    firstSpawn.hp = 0;
    expect(engine._selectTarget(hero)).toBe(closerLater);
    closerLater.x = hero.x + HERO_BASELINE.basicAttack.range + 1;
    expect(engine._selectTarget(hero)).toBe(equalDistanceSecond);
    equalDistanceSecond.x = hero.x + HERO_BASELINE.basicAttack.range + 2;
    expect(engine._selectTarget(hero)).toBeNull();
  });

  test("ignores dead, out-of-range, and non-active targets without partial tactical mutation", () => {
    const { engine, hero } = makeEngine();
    const dead = enemy("dead", hero.x + 10, hero.y, { hp: 0 });
    const far = enemy("far", hero.x + 221, hero.y);
    engine.active = [dead, far];
    expect(engine._selectTarget(hero)).toBeNull();
    expect(engine.commandHeroAttack(0, far)).toBe(false);
    expect(hero.manual).toBe(false);
    expect(hero.manualTarget).toBeNull();
  });

  test("classless Execution enforces unlock, range, health condition, pipeline, and cooldown", () => {
    const hero = createHeroModel({ id: "execution-build" });
    hero.progression.ownedNodeIds = ["P1", "P2", "P3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const target = enemy("execution target", engine.heroes[0].x + 30, engine.heroes[0].y, { hp: 170, maxHp: 500 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    expect(engine.getHeroAbilityStatus(0).find((ability) => ability.id === "P3")).toMatchObject({ available: true, cooldownSeconds: 22, resourceCost: 0, targetMode: "enemy" });
    const used = engine.useHeroAbility(0, "P3", target);
    expect(used).toMatchObject({ ok: true, abilityId: "P3", cooldownRemaining: 22, killedTarget: false });
    expect(target.hp).toBeCloseTo(170 - (16 * 1.8 * 1.25));
    expect(target.dmgBy.H0).toBeCloseTo(16 * 1.8 * 1.25);
    expect(engine.executeClasslessAbility(0, "P3", target)).toMatchObject({ ok: false, reason: "cooldown" });
    expect(engine.heroes[0].abilityCooldowns.P3).toBe(22);

    engine.heroes[0].abilityCooldowns.P3 = 0;
    const outside = enemy("outside", engine.heroes[0].x + 221, engine.heroes[0].y, { hp: 10, maxHp: 500 });
    expect(engine.executeClasslessAbility(0, "P3", outside)).toMatchObject({ ok: false, reason: "no_target" });
    random.mockRestore();
  });

  test("Killshot requires a target below 40 percent and refunds its cooldown on a kill", () => {
    const hero = createHeroModel({ id: "killshot-build" });
    hero.progression.ownedNodeIds = ["P1", "P2a", "P3a"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const target = enemy("killshot target", engine.heroes[0].x + 30, engine.heroes[0].y, { hp: 30, maxHp: 500 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    expect(engine.getHeroAbilityStatus(0).find((ability) => ability.id === "P3a")).toMatchObject({ available: true, damage: 32 });
    const used = engine.executeClasslessAbility(0, "P3a", target);
    expect(used).toMatchObject({ ok: true, cooldownRemaining: 0, killedTarget: true });
    expect(target.hp).toBe(0);
    expect(engine.heroes[0].abilityCooldowns.P3a).toBe(0);
    expect(engine.executeClasslessAbility(0, "P3a", target)).toMatchObject({ ok: false, reason: "no_target" });
    random.mockRestore();
  });

  test("Jackpot guarantees exactly the next three direct hits and not area damage", () => {
    const hero = createHeroModel({ id: "jackpot-build" });
    hero.progression.ownedNodeIds = ["F1", "F2", "F3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    const target = enemy("jackpot target", runtimeHero.x + 30, runtimeHero.y, { hp: 500, maxHp: 500 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.99);

    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "F3"))
      .toMatchObject({ available: true, cooldownSeconds: 35, resourceCost: 0, targetMode: null, chargesRemaining: 0 });
    expect(engine.executeClasslessAbility(0, "F3")).toMatchObject({ ok: true, cooldownRemaining: 35 });
    expect(runtimeHero.classlessCombatState.jackpotHitsRemaining).toBe(3);
    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "F3").chargesRemaining).toBe(3);

    const hit = (options = {}) => engine._applyHit({ sourceId: "H0", heroIndex: 0, target, dmg: 10,
      classless: true, damageCategory: "weapon", ...options });
    hit({ area: true });
    expect(runtimeHero.classlessCombatState.jackpotHitsRemaining).toBe(3);
    hit();
    hit();
    hit();
    expect(runtimeHero.classlessCombatState.jackpotHitsRemaining).toBe(0);
    hit();

    // One ordinary area hit, three guaranteed 150% crits, then one ordinary
    // hit. Jackpot bypasses chance only and uses the existing crit multiplier.
    expect(target.hp).toBe(500 - 10 - 3 * (10 * runtimeHero.d.critMult) - 10);
    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "F3").chargesRemaining).toBe(0);
    expect(engine.executeClasslessAbility(0, "F3")).toMatchObject({ ok: false, reason: "cooldown" });
    expect(runtimeHero.classlessCombatState.jackpotHitsRemaining).toBe(0);
    random.mockRestore();
  });

  test("Cleaving Strike hits its selected target and nearest adjacent enemy through the weapon pipeline", () => {
    const hero = createHeroModel({ id: "cleaving-build" });
    hero.progression.ownedNodeIds = ["V1", "V2", "V3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    const primary = enemy("primary", runtimeHero.x + 30, runtimeHero.y);
    const nearest = enemy("nearest adjacent", runtimeHero.x + 35, runtimeHero.y, { hp: 200, maxHp: 200 });
    const farther = enemy("far adjacent", runtimeHero.x + 40, runtimeHero.y, { hp: 200, maxHp: 200 });
    const outside = enemy("outside adjacency", runtimeHero.x + 90, runtimeHero.y);
    engine.active = [primary, nearest, farther, outside];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "V3")).toMatchObject({
      available: true, cooldownSeconds: 20, resourceCost: 0, targetMode: "enemy", range: 220,
    });
    const result = engine.useHeroAbility(0, "V3", primary);
    expect(result).toMatchObject({ ok: true, abilityId: "V3", cooldownRemaining: 20, killedTarget: false });
    expect(result.affectedTargets).toEqual([primary, nearest]);
    expect(primary.hp).toBeCloseTo(500 - 16 * 1.6 * 1.08);
    expect(nearest.hp).toBeCloseTo(200 - 16 * 0.4 * 1.08);
    expect(farther.hp).toBe(200);
    expect(outside.hp).toBe(500);
    expect(engine.useHeroAbility(0, "V3", primary)).toMatchObject({ ok: false, reason: "cooldown" });
    random.mockRestore();
  });

  test("Rally heals living allies within eight units, clamps at max HP, and does not revive", () => {
    const hero = createHeroModel({ id: "rally-build" });
    hero.progression.ownedNodeIds = ["T1", "T2", "T2a"];
    const ally = createHeroModel({ id: "rally-ally" });
    const nearMax = createHeroModel({ id: "rally-near-max" });
    const distant = createHeroModel({ id: "rally-distant" });
    const dead = createHeroModel({ id: "rally-dead" });
    ally.combat.hp = 200;
    nearMax.combat.hp = 295;
    distant.combat.hp = 200;
    dead.combat.hp = 0;
    const sim = { ...createNewState(), heroes: [hero, ally, nearMax, distant, dead] };
    const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 1 });
    const [source, nearby, almostFull, far, fallen] = engine.heroes;
    source.ref.hp = 250;
    nearby.x = source.x + 7;
    almostFull.x = source.x + 6;
    far.x = source.x + 9;
    const result = engine.useHeroAbility(0, "T2a");
    // This build owns T1 Readiness, so its 5% active cooldown recovery changes
    // Rally's canonical 22-second base cooldown to 20.9 seconds.
    expect(result).toMatchObject({ ok: true, abilityId: "T2a", cooldownRemaining: 20.9 });
    expect(result.affectedTargets).toEqual([source, nearby, almostFull]);
    expect(source.ref.hp).toBe(280);
    expect(nearby.ref.hp).toBe(230);
    expect(almostFull.ref.hp).toBe(almostFull.d.maxHp);
    expect(far.ref.hp).toBe(200);
    expect(fallen.ref.hp).toBe(0);
    expect(engine.useHeroAbility(0, "T2a")).toMatchObject({ ok: false, reason: "cooldown" });
  });

  test("War Cry buffs only living allies in eight units and accelerates their basic attack cooldown", () => {
    const hero = createHeroModel({ id: "war-cry-build" });
    hero.progression.ownedNodeIds = ["V1", "V2", "V3a", "S1"];
    const ally = createHeroModel({ id: "war-cry-ally" });
    const distant = createHeroModel({ id: "war-cry-distant" });
    const dead = createHeroModel({ id: "war-cry-dead" });
    dead.combat.hp = 0;
    const sim = { ...createNewState(), heroes: [hero, ally, distant, dead] };
    const engine = new Engine({ getContext: () => null }, sim, { enemies: [], total: 1 });
    const [source, nearby, far, fallen] = engine.heroes;
    nearby.x = source.x + 7;
    far.x = source.x + 9;
    const status = engine.getHeroAbilityStatus(0).find(({ id }) => id === "V3a");
    expect(status).toMatchObject({ available: true, cooldownSeconds: 30, resourceCost: 0, range: 8, targetMode: null });

    const result = engine.useHeroAbility(0, "V3a");
    expect(result).toMatchObject({ ok: true, abilityId: "V3a", cooldownRemaining: 30 });
    expect(result.affectedTargets).toEqual([source, nearby]);
    expect(source.warCryUntil).toBe(6);
    expect(nearby.warCryUntil).toBe(6);
    expect(far.warCryUntil).toBe(0);
    expect(fallen.warCryUntil).toBe(0);
    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "V3a")).toMatchObject({ active: true, activeRemaining: 6 });
    expect(engine.useHeroAbility(0, "V3a")).toMatchObject({ ok: false, reason: "cooldown" });

    engine.spawnQueue = [];
    engine.active = [];
    source.manual = true;
    source.cd = 1;
    engine.update(0.5);
    expect(source.cd).toBeCloseTo(1 - 0.5 * (1.2 / 1.05));
    expect(nearby.warCryUntil).toBe(6);
    expect(nearby.warCryAttackSpeedBonus).toBe(0.15);
  });

  test("classless active ability failure does not charge cooldown, HP, or resource", () => {
    const hero = createHeroModel({ id: "failed-ability-build" });
    hero.progression.ownedNodeIds = ["P1", "P2", "P3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const target = enemy("healthy target", engine.heroes[0].x + 30, engine.heroes[0].y, { hp: 200, maxHp: 500 });
    engine.active = [target];
    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "P3")).toMatchObject({ available: false, reason: "target_health" });
    const result = engine.executeClasslessAbility(0, "P3", target);
    expect(result).toMatchObject({ ok: false, reason: "target_health" });
    expect(target.hp).toBe(200);
    expect(engine.heroes[0].abilityCooldowns.P3).toBeUndefined();
    expect(engine.heroes[0].ref.hp).toBe(300);
    expect(engine.heroes[0].mana).toBe(90);
  });

  test("Smoke Bomb is self-targeted, blocks direct targeting, and expires on its timer", () => {
    const hero = createHeroModel({ id: "smoke-build" });
    hero.progression.ownedNodeIds = ["S1", "S2", "S2a"];
    const ally = createHeroModel({ id: "smoke-ally" });
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero, ally] }, { enemies: [], total: 1 });
    const [smoke, other] = engine.heroes;
    const target = enemy("direct target", smoke.x + 20, smoke.y - 30);
    engine.active = [target];

    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "S2a")).toMatchObject({
      available: true, targetMode: null, cooldownSeconds: 20, active: false,
    });
    expect(engine.useHeroAbility(0, "S2a")).toMatchObject({ ok: true, cooldownRemaining: 20 });
    expect(smoke.untargetableUntil).toBe(1.5);
    expect(engine._nearestHeroEntity(target.x, target.y, 200).obj).toBe(other);
    expect(engine.getHeroAbilityStatus(0).find(({ id }) => id === "S2a")).toMatchObject({ active: true, activeRemaining: 1.5 });
    engine.time = 1.51;
    expect(engine._nearestHeroEntity(target.x, target.y, 200).obj).toBe(smoke);
  });

  test("Vanish bonus is consumed once by the next direct weapon hit and obeys the situational cap", () => {
    const hero = createHeroModel({ id: "vanish-build" });
    hero.progression.ownedNodeIds = ["S1", "S2", "S3", "S3a"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    const first = enemy("first", runtimeHero.x + 30, runtimeHero.y, { hp: 500, maxHp: 500 });
    const second = enemy("second", runtimeHero.x + 40, runtimeHero.y, { hp: 500, maxHp: 500 });
    engine.active = [first, second];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    expect(engine.useHeroAbility(0, "S3a")).toMatchObject({ ok: true, cooldownRemaining: 25 });
    expect(runtimeHero.untargetableUntil).toBe(3);
    expect(engine._applyHit({ sourceId: "H0", heroIndex: 0, target: first, dmg: 16, classless: true, damageCategory: "weapon" })).toBe(true);
    expect(first.hp).toBe(476); // +80% is constrained by the shared +50% situational cap.
    expect(runtimeHero.classlessCombatState.vanishDamagePending).toBe(0);
    expect(engine._applyHit({ sourceId: "H0", heroIndex: 0, target: second, dmg: 16, classless: true, damageCategory: "weapon" })).toBe(true);
    expect(second.hp).toBe(484);
    random.mockRestore();
  });

  test("untargetability leaves area damage active and enemy bolts retarget at impact", () => {
    const hidden = createHeroModel({ id: "hidden" });
    hidden.progression.ownedNodeIds = ["S1", "S2", "S2a"];
    const visible = createHeroModel({ id: "visible" });
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hidden, visible] }, { enemies: [], total: 1 });
    const [smoke, ally] = engine.heroes;
    const attacker = { type: "darkElf", x: smoke.x, y: smoke.y - 40, damage: 20, attackRange: 245 };
    engine.useHeroAbility(0, "S2a");
    engine.active = [enemy("wave target", smoke.x + 20, smoke.y - 60)];
    engine.spawnQueue = [];
    const hiddenHp = smoke.ref.hp;
    const allyHp = ally.ref.hp;
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    engine._explodeNapalm(smoke.x, smoke.y, { splash: 70, dmg: 10, sourceId: "Eboss" });
    expect(smoke.ref.hp).toBeLessThan(hiddenHp); // AoE still lands while untargetable.
    smoke.ref.hp = hiddenHp;
    engine._throwEnemyBolt(attacker, { kind: "hero", obj: smoke }, 20, "#fff");
    const bolt = engine.projectiles[0];
    engine.update(0.01);
    expect(bolt.target).toMatchObject({ kind: "hero", obj: ally });
    engine._resolveEnemyBolt(bolt);
    expect(smoke.ref.hp).toBe(hiddenHp);
    expect(ally.ref.hp).toBeLessThan(allyHp);
    random.mockRestore();
  });

  test("Phantom Strike teleports behind the target and uses the weapon pipeline with conditional damage", () => {
    const hero = createHeroModel({ id: "phantom-build" });
    hero.progression.ownedNodeIds = ["I1", "I2", "I3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    const target = enemy("unengaged", runtimeHero.x + 60, runtimeHero.y - 20, { hp: 500, maxHp: 500 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    const result = engine.useHeroAbility(0, "I3", target);
    expect(result).toMatchObject({ ok: true, abilityId: "I3", cooldownRemaining: 22, killedTarget: false });
    expect(runtimeHero.x).toBe(target.x);
    expect(runtimeHero.y).toBe(target.y - 30);
    expect(target.hp).toBe(500 - 16 * 1.5 * 1.5);
    expect(engine.useHeroAbility(0, "I3", target)).toMatchObject({ ok: false, reason: "cooldown" });
    random.mockRestore();
  });

  test("Phantom Strike omits its conditional bonus when the enemy is targeting the caster", () => {
    const hero = createHeroModel({ id: "phantom-engaged-build" });
    hero.progression.ownedNodeIds = ["I1", "I2", "I3"];
    const engine = new Engine({ getContext: () => null }, { ...createNewState(), heroes: [hero] }, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    const target = enemy("engaged", runtimeHero.x + 20, runtimeHero.y - 20,
      { type: "lieutenant", hp: 500, maxHp: 500 });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    expect(engine._selectEnemyTacticalTarget(target).obj).toBe(runtimeHero);
    expect(engine.useHeroAbility(0, "I3", target)).toMatchObject({ ok: true });
    expect(target.hp).toBe(500 - 16 * 1.5);
    random.mockRestore();
  });

  test("Shared Strike deals one 24 raw neutral hit, costs no resource, and enforces 12 seconds", () => {
    const { engine, sim, hero } = makeEngine();
    const target = enemy("primary", hero.x + 80, hero.y);
    const adjacent = enemy("adjacent", hero.x + 90, hero.y);
    engine.active = [target, adjacent];
    const goldBefore = sim.gold;
    const hpBefore = hero.ref.hp;
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

    expect(engine.getHeroAbilityStatus(0)[0]).toMatchObject({
      id: "shared_strike", available: true, cooldown: 0, damage: 24, cooldownSeconds: 12,
      resourceCost: 0, desc: expect.stringContaining("24 raw direct-hit weapon damage at baseline"),
    });
    expect(engine.useHeroAbility(0, "shared_strike")).toBe(true);
    expect(engine.effects.some((effect) => effect.kind === "shared_strike" && effect.x === target.x)).toBe(true);
    expect(target.hp).toBe(476);
    expect(adjacent.hp).toBe(500);
    expect(target.dmgBy.H0).toBe(24);
    expect(target.stunUntil).toBeUndefined();
    expect(target.slowUntil).toBeUndefined();
    expect(hero.ref.hp).toBe(hpBefore);
    expect(hero.mana).toBe(90);
    expect(sim.gold).toBe(goldBefore);
    expect(engine.getHeroAbilityStatus(0)[0]).toMatchObject({ available: false, cooldown: 12 });
    expect(engine.useSharedStrike(0, target)).toBe(false);
    expect(target.hp).toBe(476);

    engine.active = [];
    engine.update(6);
    expect(engine.heroes[0].abilityCooldowns.shared_strike).toBe(6);
    engine.update(6.01);
    expect(engine.heroes[0].abilityCooldowns.shared_strike).toBe(0);
    random.mockRestore();
  });

  test("Rally emits healing feedback only for restored living allies and never revives", () => {
    const caster = createHeroModel({ id: "rally-caster" });
    caster.progression.ownedNodeIds = ["T1", "T2", "T2a"];
    const wounded = createHeroModel({ id: "rally-wounded" });
    const full = createHeroModel({ id: "rally-full" });
    const dead = createHeroModel({ id: "rally-dead" });
    wounded.combat.hp = 250;
    dead.combat.hp = 0;
    const engine = new Engine({ getContext: () => null },
      { ...createNewState(), heroes: [caster, wounded, full, dead] }, { enemies: [], total: 1 });
    engine.heroes[1].x = engine.heroes[0].x + 5;
    engine.heroes[2].x = engine.heroes[0].x + 6;
    engine.heroes[3].x = engine.heroes[0].x + 7;

    const result = engine.useHeroAbility(0, "T2a");
    expect(result).toMatchObject({ ok: true, abilityId: "T2a" });
    expect(engine.heroes[1].ref.hp).toBe(280);
    expect(engine.heroes[2].ref.hp).toBe(300);
    expect(engine.heroes[3].ref.hp).toBe(0);
    expect(engine.effects.filter((effect) => effect.kind === "heal").map((effect) => effect.x))
      .toContain(engine.heroes[1].x);
    expect(engine.effects.filter((effect) => effect.kind === "heal").map((effect) => effect.x))
      .not.toContain(engine.heroes[2].x);
    expect(engine.effects.filter((effect) => effect.kind === "heal").map((effect) => effect.x))
      .not.toContain(engine.heroes[3].x);
  });

  test("Shared Strike applies the approved critical multiplier and rejects invalid targets atomically", () => {
    const { engine, hero } = makeEngine();
    const target = enemy("target", hero.x + 40, hero.y);
    const outside = enemy("outside", hero.x + 221, hero.y);
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0);
    expect(engine.useSharedStrike(0, outside)).toBe(false);
    expect(engine.heroes[0].abilityCooldowns.shared_strike).toBeUndefined();
    expect(target.hp).toBe(500);
    expect(engine.useSharedStrike(0, target)).toBe(true);
    expect(target.hp).toBe(464);
    random.mockRestore();
  });

  test("classless death writes nested HP and triggers the existing defeat lifecycle", () => {
    const { engine, sim, onEnd, hero } = makeEngine();
    sim.heroes[0].combat.hp = 1;
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    engine._enemyAttack({ type: "goblin", damage: 10 }, { kind: "hero", obj: hero });
    expect(sim.heroes[0].combat.hp).toBe(0);
    expect(hero.alive).toBe(false);
    engine._checkEnd();
    expect(onEnd).toHaveBeenCalledWith(expect.objectContaining({ victory: false, reason: "heroes" }));
    random.mockRestore();
  });

  test("enemy deaths use the normal kill, reward, and attribution lifecycle", () => {
    const { engine, sim, hero } = makeEngine();
    const target = enemy("fragile", hero.x + 20, hero.y, { hp: 16, maxHp: 16, tier: "basic" });
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0.5);
    engine._fire("H0", hero, target, hero.d, true);
    engine._applyHit(engine.projectiles[0]);
    expect(target._dead).toBe(true);
    expect(engine.killed).toBe(1);
    expect(sim.kills.total).toBe(1);
    expect(engine.xpGains.heroes[0]).toBeGreaterThan(0);
    random.mockRestore();
  });

  test("equipped bow attacks use source-bundle projectiles and source-bundle impact events", () => {
    const { engine, hero } = makeEngine();
    hero.model.equipment = { PrimaryWeapon: { weaponType: "bow" } };
    const target = enemy("bow target", hero.x + 60, hero.y);
    engine.active = [target];
    const random = jest.spyOn(Math, "random").mockReturnValue(0);

    engine._fire("H0", hero, target, hero.d, true);
    expect(engine.projectiles[0].visualType).toBe("arrow");
    expect(engine.projectiles[0].vfxAssetId).toMatch(/^arrow0[1-4]$/);
    engine._applyHit(engine.projectiles[0]);
    const impact = engine.effects.find((effect) => effect.kind === "hit");
    expect(impact.crit).toBe(true);
    expect(combatVfxAssetId(impact)).toBe("impactBurst07");
    random.mockRestore();
  });

  test("equipped sword swings and Shared Strike select supplied source artwork", () => {
    const { engine, hero } = makeEngine();
    hero.model.equipment = { PrimaryWeapon: { weaponType: "sword" } };
    const target = enemy("sword target", hero.x + 40, hero.y);
    engine.active = [target];
    engine._fire("H0", hero, target, hero.d, true);
    expect(combatVfxAssetId(engine.effects.find((effect) => effect.kind === "weapon_swing")))
      .toBe("impactSlash04");

    expect(engine.useSharedStrike(0, target)).toBe(true);
    expect(combatVfxAssetId(engine.effects.find((effect) => effect.kind === "shared_strike")))
      .toBe("impactCrescent08");
  });
});
