import * as C from "./config";
import { buildWave, createNewState } from "./logic";
import { Engine } from "./engine";

function engineFor(state = createNewState(["knight"])) {
  return new Engine({ getContext: () => null }, state, { enemies: [], total: 0 });
}

describe("authored campaign progression content", () => {
  test("adds chapter identity and distinct authored encounters for waves 6 through 20", () => {
    expect(Object.keys(C.AUTHORED_WAVE_CONTENT).map(Number)).toEqual(
      Array.from({ length: 15 }, (_, index) => index + 6)
    );
    expect(C.campaignChapterForWave(6).title).toBe("March of the Warbands");
    expect(C.campaignChapterForWave(20).title).toBe("Abyssal Siege");
    expect(C.campaignChapterForWave(21).title).toBe("Endless March");
    expect(new Set(Object.values(C.AUTHORED_WAVE_CONTENT).map((wave) => wave.objectives.join(","))).size)
      .toBeGreaterThan(1);

    const wave = buildWave(Object.assign(createNewState(), { wave: 20 }), () => 0.5);
    expect(wave.chapter.title).toBe("Abyssal Siege");
    expect(wave.enemies.filter((enemy) => enemy.boss).map((enemy) => enemy.type))
      .toEqual(["abyssalMatriarch"]);
    expect(buildWave(Object.assign(createNewState(), { wave: 5 }), () => 0.5)
      .enemies.filter((enemy) => enemy.boss).map((enemy) => enemy.type)).toEqual(["demon"]);
  });

  test("new enemy roles use combat properties rather than appearance-only variants", () => {
    expect(C.ENEMIES.hellhound.speed).toBeGreaterThan(C.ENEMIES.goblin.speed);
    expect(C.ENEMIES.ironbound.affinities[C.DAMAGE_TYPES.KNIGHT_MELEE]).toBe("resistant");
    expect(C.ENEMIES.ironbound.affinities[C.DAMAGE_TYPES.FIRE]).toBe("susceptible");
    expect(C.ENEMIES.stormWraith.floats).toBe(true);
    expect(C.ENEMIES.stormWraith.attackRange).toBeUndefined();
    expect(C.SPEC_POOL).toContain("stormWraith");
  });

  test("Behemoth shockwave executes against defenders in Engine combat", () => {
    const state = createNewState(["knight"]);
    const engine = engineFor(state);
    const hero = engine.heroes[0];
    const before = hero.ref.hp;
    jest.spyOn(Math, "random").mockReturnValue(0.99);

    expect(engine._bossShockwave({ damage: 20, color: "#fff" }, { kind: "hero", obj: hero })).toBe(true);
    expect(hero.ref.hp).toBeLessThan(before);
    expect(engine.effects.some((effect) => effect.kind === "boss_shockwave")).toBe(true);
    Math.random.mockRestore();
  });

  test("Abyssal Matriarch summons its ranged adds and launches its signature bolt", () => {
    const engine = engineFor();
    const boss = {
      id: "matriarch", type: "abyssalMatriarch", name: "Abyssal Matriarch", boss: true,
      x: engine.heroes[0].x, y: engine.heroes[0].y - 80, hp: 4100, maxHp: 4100,
      damage: 30, color: "#E879F9", attackRange: 380, abilityCd: 0, atkCd: 10,
      speed: 0, affinities: {},
    };
    engine.active = [boss];

    engine._updateEnemy(boss, 0.01);

    expect(engine.active.filter((enemy) => enemy.type === "stormWraith")).toHaveLength(2);
    expect(engine.projectiles.some((projectile) => projectile.kind === "enemyBolt" && projectile.magic))
      .toBe(true);
    expect(boss.abilityCd).toBe(8);
  });
});
