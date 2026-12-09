import { autoManageClasslessHero, chooseAutoBuildFocus } from "./classlessAutoPilot";
import { createHeroModel } from "./heroModel";

describe("classless full-auto build management", () => {
  test("focuses and spends available AP and SP deterministically", () => {
    const hero = createHeroModel({ id: "auto-warden" });
    hero.autonomy = { mode: "full", focusBranch: "Warden" };
    hero.progression = { level: 1, xp: 0, ap: 1, sp: 2, ownedNodeIds: [] };

    const managed = autoManageClasslessHero(hero);

    expect(managed.autonomy.focusBranch).toBe("Warden");
    expect(managed.combat.stats.defense).toBe(12);
    expect(managed.progression.sp).toBe(0);
    expect(managed.progression.ap).toBe(0);
    expect(managed.progression.ownedNodeIds).toEqual(["W1"]);
    expect(hero.progression).toEqual({ level: 1, xp: 0, ap: 1, sp: 2, ownedNodeIds: [] });
  });

  test("chooses a stable combat specialization for an unassigned hero", () => {
    const hero = createHeroModel({ id: "auto-stable" });
    expect(chooseAutoBuildFocus(hero)).toBe(chooseAutoBuildFocus(hero));
  });
});
