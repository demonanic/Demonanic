import { buildWave, createNewState } from "./logic";
import { Engine } from "./engine";

function engineFor(waveNumber) {
  const state = createNewState(["knight"]);
  state.wave = waveNumber;
  const wave = buildWave(state, () => 0.5);
  return { engine: new Engine({ getContext: () => null }, state, wave), wave };
}

describe("production boss reinforcement scheduling", () => {
  test("Wave 5 roster has one Demon, two Lieutenants, and its configured base count", () => {
    const { wave } = engineFor(5);
    const baseCount = wave.total - 3;
    expect(wave.enemies.filter((enemy) => enemy.boss).map((enemy) => enemy.type)).toEqual(["demon"]);
    expect(wave.enemies.filter((enemy) => enemy.type === "lieutenant")).toHaveLength(2);
    expect(baseCount).toBeGreaterThan(0);
    expect(wave.total).toBe(23);
    expect(new Set(wave.enemies.map((enemy) => enemy.id)).size).toBe(wave.total);
  });

  test("Wave 4 to 5 to 6 keeps boss and lieutenant additions wave-scoped", () => {
    const wave4 = engineFor(4).wave;
    const wave5 = engineFor(5).wave;
    const wave6 = engineFor(6).wave;

    expect(wave4.enemies.filter((enemy) => enemy.boss)).toHaveLength(0);
    expect(wave4.enemies.filter((enemy) => enemy.type === "lieutenant")).toHaveLength(1);
    expect(wave5.enemies.filter((enemy) => enemy.type === "demon")).toHaveLength(1);
    expect(wave5.enemies.filter((enemy) => enemy.type === "lieutenant")).toHaveLength(2);
    expect(wave6.enemies.filter((enemy) => enemy.boss)).toHaveLength(0);
    expect(wave6.enemies.filter((enemy) => enemy.type === "lieutenant")).toHaveLength(2);
  });

  test("Wave 5 queue releases one roster enemy per 0.75 seconds", () => {
    const { engine, wave } = engineFor(5);
    const first = engine.spawnQueue[0];
    engine.update(0);
    expect(engine.active.map((enemy) => enemy.id)).toEqual([first.id]);
    expect(engine.spawnQueue).toHaveLength(wave.total - 1);
    engine.update(0.74);
    expect(engine.active).toHaveLength(1);
    engine.update(0.02);
    expect(engine.active).toHaveLength(2);
    expect(engine.spawnQueue).toHaveLength(wave.total - 2);
  });

  test("reinforcements cannot raise the authored concurrent release cap", () => {
    const { engine } = engineFor(5);
    engine._updateEnemy = jest.fn();
    engine.active = Array.from({ length: 12 }, (_, id) => ({
      id: `active-${id}`, type: "test", hp: 1, x: 0, y: 0,
    }));
    const queuedBeforeAdds = engine.spawnQueue.length;
    const add = (id) => ({ id, _scoutLane: 0, hp: 1, maxHp: 1, speed: 0, damage: 0 });
    engine.injectEnemy(add("reinforcement-1"));
    engine.injectEnemy(add("reinforcement-2"));
    engine.update(0.01);

    expect(engine.wave.total).toBe(engine.authoredWaveTotal + 2);
    expect(engine.active).toHaveLength(14);
    expect(engine.spawnQueue).toHaveLength(queuedBeforeAdds);
  });

  test.each([
    [5, "demon", "skeleton", 2],
    [10, "imperialNecromancer", "skeleton", 3],
    [20, "abyssalMatriarch", "stormWraith", 2],
  ])("Wave %i %s performs only one reinforcement burst", (waveNumber, bossType, addType, expectedAdds) => {
    const { engine } = engineFor(waveNumber);
    const boss = {
      id: `boss-${waveNumber}`, type: bossType, name: bossType, boss: true,
      x: engine.heroes[0].x, y: engine.heroes[0].y - 80,
      hp: 5000, maxHp: 5000, damage: 10, color: "#fff", attackRange: 420,
      abilityCd: 0,
    };
    engine.active = [boss];
    engine._nearestDefender = () => ({ kind: "hero", obj: engine.heroes[0] });
    engine._throwNapalm = () => {};
    engine._throwEnemyBolt = () => {};

    engine._updateEnemy(boss, 0.01);
    expect(engine.active.filter((enemy) => enemy.type === addType)).toHaveLength(expectedAdds);
    const totalAfterFirstBurst = engine.wave.total;
    expect(totalAfterFirstBurst).toBe(engine.authoredWaveTotal + expectedAdds);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      boss.abilityCd = 0;
      engine._updateEnemy(boss, 0.01);
    }
    expect(engine.active.filter((enemy) => enemy.type === addType)).toHaveLength(expectedAdds);
    expect(engine.wave.total).toBe(totalAfterFirstBurst);
  });

  test("Wave 6 keeps its authored roster and normal queue cadence", () => {
    const { engine, wave } = engineFor(6);
    expect(wave.hasBoss).toBe(false);
    expect(wave.total).toBe(wave.enemies.length);
    engine.update(0.75);
    expect(engine.active).toHaveLength(1);
    expect(engine.spawnQueue).toHaveLength(wave.total - 1);
  });

  test("starting the same Engine twice schedules only one animation loop", () => {
    const { engine } = engineFor(5);
    const originalRequestAnimationFrame = global.requestAnimationFrame;
    global.requestAnimationFrame = jest.fn(() => 1);
    try {
      engine.start();
      engine.start();
      expect(global.requestAnimationFrame).toHaveBeenCalledTimes(1);
    } finally {
      engine.stop();
      global.requestAnimationFrame = originalRequestAnimationFrame;
    }
  });
});
