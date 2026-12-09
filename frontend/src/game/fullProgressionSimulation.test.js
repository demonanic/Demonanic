import { CAMPAIGN_STRATEGIES, runFullCampaign, summarizeCampaigns } from "./fullProgressionSimulation";
import { Engine } from "./engine";
import { createNewState, createHero, setClasslessSquad, heroDerived, upgradeBuilding, buildWave } from "./logic";
import { createEquipmentItem, equipItem } from "./equipment";
import { purchaseClasslessNode } from "./classlessProgression";

beforeAll(() => {
  if (typeof global.structuredClone !== "function") global.structuredClone = (value) => JSON.parse(JSON.stringify(value));
});

describe("production-backed progression campaign harness", () => {
  test("retains state and deterministically simulates real generated waves", () => {
    const first = runFullCampaign(7811, "balanced", 3);
    const repeated = runFullCampaign(7811, "balanced", 3);
    expect(first).toEqual(repeated);
    expect(first.waves.map((row) => row.wave)).toEqual([1, 2, 3]);
    expect(first.waves[0]).toHaveProperty("enemyHp");
    expect(first.waves[0]).toHaveProperty("equipmentBonuses");
    expect(CAMPAIGN_STRATEGIES).toHaveLength(7);
    expect(summarizeCampaigns([first]).waveRows).toHaveLength(100);
    expect(runFullCampaign(7811, "hero-first", 3).firstPurchaseWave).toBe(2);
    const extendedState = createNewState();
    setClasslessSquad(extendedState);
    extendedState.wave = 100;
    const authoredWave100 = buildWave(extendedState, () => 0.5);
    expect(authoredWave100.hasBoss).toBe(true);
    expect(authoredWave100.enemies.length).toBeGreaterThan(0);
    expect(authoredWave100.enemies.every((enemy) => enemy.hp > 0 && enemy.damage > 0)).toBe(true);
  });

  test("characterizes classless gear, production perks, and building upgrade effects", () => {
    const state = createNewState();
    setClasslessSquad(state);
    const weapon = createEquipmentItem(5, "PrimaryWeapon", () => 0.2, "counterfactual");
    const armor = createEquipmentItem(5, "Chest", () => 0.2, "counterfactual");
    state.vault.push(weapon, armor);
    expect(equipItem(state, 0, weapon.id)).toBe(true);
    expect(equipItem(state, 0, armor.id)).toBe(true);
    const classlessEngine = new Engine({ getContext: () => null }, state, { enemies: [], total: 0 });
    expect(classlessEngine.heroes[0].d.attack).toBe(16 + weapon.stats.attack);
    expect(classlessEngine.heroes[0].d.defense).toBe(10 + armor.stats.defense);
    expect(classlessEngine.heroes[0].d.maxHp).toBe(300 + armor.stats.maxHP);

    const legacy = createHero("archer");
    const legacyBase = heroDerived(legacy);
    legacy.equipment.PrimaryWeapon = weapon;
    const legacyEquipped = heroDerived(legacy);
    expect(legacyEquipped.attack).toBeGreaterThan(legacyBase.attack);
    expect(legacyEquipped.gear.attack).toBe(22);
    const weaponEquipped = legacyEquipped;
    legacy.equipment.Chest = armor;
    const armorEquipped = heroDerived(legacy);
    expect(armorEquipped.defense).toBeGreaterThan(weaponEquipped.defense);
    expect(armorEquipped.maxHp).toBeGreaterThan(weaponEquipped.maxHp);

    state.heroes[0].progression.ap = 1;
    const perk = purchaseClasslessNode(state.heroes[0], "V1");
    expect(perk.ok).toBe(true);
    state.heroes[0].progression = perk.progression;
    const perkEngine = new Engine({ getContext: () => null }, state, { enemies: [], total: 0 });
    expect(perkEngine.heroes[0].d.classlessEffects.weaponDamage).toBe(0.08);

    const buildingState = createNewState();
    expect(upgradeBuilding(buildingState, "mine")).toBe(true);
    expect(buildingState.buildings.mine.level).toBe(2);
    expect(buildingState.gold).toBe(400);
    expect(buildingState.stone).toBe(110);
  });

  test("runs 100 paired sequential campaigns for every progression strategy", () => {
    const seeds = Array.from({ length: 100 }, (_, index) => 7811 + index);
    const runs = Object.fromEntries(CAMPAIGN_STRATEGIES.map((strategy) => [strategy,
      seeds.map((seed) => runFullCampaign(seed, strategy, 100))]));
    const summaries = Object.fromEntries(Object.entries(runs).map(([strategy, campaigns]) => [strategy, summarizeCampaigns(campaigns)]));
    // eslint-disable-next-line no-console
    const compact = Object.fromEntries(Object.entries(summaries).map(([strategy, summary]) => [strategy, {
      campaigns: summary.campaigns, completed: summary.completed, completionRatePct: summary.completionRatePct,
      meanWavesCleared: summary.meanWavesCleared, meanDefeatWave: summary.meanDefeatWave,
      meanFirstPurchaseWave: summary.meanFirstPurchaseWave, campaignsWithRecruit: summary.campaignsWithRecruit,
      freeLivesUsed: summary.freeLivesUsed, paidRevivalCount: summary.paidRevivalCount, paidRevivalGold: summary.paidRevivalGold,
      meanFinalGold: summary.meanFinalGold, meanFinalStone: summary.meanFinalStone,
      waveRows: summary.waveRows.filter((row) => row.reached).map((row) => ({
        wave: row.wave, reached: row.reached, clearRatePct: row.clearRatePct, deaths: row.deaths,
        meanEnemyHp: row.meanEnemyHp, meanEnemyDamage: row.meanEnemyDamage,
        meanDamageTaken: row.meanDamageTaken, meanClearSeconds: row.meanClearSeconds,
        meanHeroLevel: row.meanHeroLevel, meanOwnedNodes: row.meanOwnedNodes,
        tierThreeNodeOwners: row.tierThreeNodeOwners, meanHeroAttack: row.meanHeroAttack,
        meanTowerLevel: row.meanTowerLevel, enemyComposition: row.enemyComposition,
        meanHeroDamageDealt: row.meanHeroDamageDealt, meanTowerDamageDealt: row.meanTowerDamageDealt,
        meanTowerKills: row.meanTowerKills, meanTowerXp: row.meanTowerXp,
        meanTowerAmmoConsumed: row.meanTowerAmmoConsumed, meanCastleDamage: row.meanCastleDamage,
        meanGold: row.meanGold, meanGoldEarned: row.meanGoldEarned, meanGoldSpent: row.meanGoldSpent,
        meanProductionGold: row.meanProductionGold, meanProductionStone: row.meanProductionStone,
        meanProductionMetal: row.meanProductionMetal, failedAttempts: row.failedAttempts, retries: row.retries,
        meanHeroes: row.meanHeroes, meanTowers: row.meanTowers, meanGearDrops: row.meanGearDrops, boss: row.boss,
      })),
    }]));
    require("fs").writeFileSync("/tmp/demonanic-full-progression-campaigns-100.json", JSON.stringify(runs));
    require("fs").writeFileSync("/tmp/demonanic-full-progression-100.json", JSON.stringify(compact));
    console.log("FULL_CAMPAIGN_100_SEED", JSON.stringify(compact));
    expect(Object.values(runs).every((campaigns) => campaigns.length === 100)).toBe(true);
    expect(Object.values(runs).flat().every((campaign) => campaign.waves.every((row, i, rows) => i === 0 || row.wave >= rows[i - 1].wave))).toBe(true);
  }, 600000);
});
