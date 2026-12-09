import { Engine, LAYOUT } from "./engine";
import { createNewState } from "./logic";

function engineWithBarricades(barricadedLanes = []) {
  const sim = createNewState(["knight"]);
  for (const lane of barricadedLanes) sim.barricades[lane] = { hp: 1000, maxHp: 1000 };
  return new Engine({ getContext: () => null }, sim, { enemies: [], total: 0 });
}

function enemy(overrides = {}) {
  return {
    type: "skeleton", hp: 100, maxHp: 100, speed: 100, damage: 1,
    x: 42, y: 100, lane: 0, atkCd: 10, floats: false,
    dmgBy: {}, affinities: {}, ...overrides,
  };
}

describe("barricade lane behavior", () => {
  afterEach(() => jest.restoreAllMocks());

  test("ground scout lane choice favors live barricades and ignores tower threat", () => {
    jest.spyOn(Math, "random").mockReturnValue(0.5);
    const engine = engineWithBarricades([3]);
    engine.towers = [{ x: LAYOUT.W * 0.7, ref: { hp: 1000 }, d: { damage: 10000 } }];
    const groundScout = enemy();
    engine.injectEnemy(groundScout);

    // The tower is in lane 3 too; the live barricade attracts ground enemies
    // independently of tower damage, which is no longer part of lane cost.
    expect(groundScout.lane).toBe(3);
  });

  test("flying scouts ignore barricades when choosing a lane", () => {
    jest.spyOn(Math, "random").mockReturnValue(0.5);
    const engine = engineWithBarricades([3]);
    const flyingScout = enemy({ floats: true });
    engine.injectEnemy(flyingScout);
    expect(flyingScout.lane).toBe(0);
  });

  test("tower damage does not reroute ground enemies", () => {
    jest.spyOn(Math, "random").mockReturnValue(0.5);
    const engine = engineWithBarricades([]);
    engine.towers = [{ x: LAYOUT.W / 10, ref: { hp: 1000 }, d: { damage: 10000 } }];
    const groundScout = enemy();
    engine.injectEnemy(groundScout);
    expect(groundScout.lane).toBe(0);
  });

  test("ground enemies move at 60 percent speed in a barricaded lane", () => {
    const engine = engineWithBarricades([0]);
    const ground = enemy();
    engine._updateEnemy(ground, 0.1);
    expect(ground.y).toBeCloseTo(106);
  });

  test("flying enemies ignore barricade movement slowing and collision", () => {
    const engine = engineWithBarricades([0]);
    const flyer = enemy({ type: "ghost", floats: true, y: LAYOUT.WALL_Y - 2 });
    engine._updateEnemy(flyer, 0.1);
    expect(flyer.y).toBeCloseTo(LAYOUT.WALL_Y + 8);
    expect(engine.sim.barricades[0].hp).toBe(1000);
  });
});
