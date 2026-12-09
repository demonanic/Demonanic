// Stateful campaign harness built from the production game state, preparation
// functions, wave generator, Engine, and battle completion adapter.
import { Engine } from "./engine";
import {
  buildWave, createNewState, setClasslessSquad, recruitHero, produce, buyWorker,
  chargeUpkeep, buildTower, upgradeTower, chooseTowerSpecialization, repairCastle, repairTower, upgradeBuilding, repairBuilding, resupplyTower,
  buyBarricade, repairBarricade, replaceBarricade,
  reviveHero, freeLife,
} from "./logic";
import { stageBattleCompletion } from "./battleCompletion";
import { ensureShoppe, buyShoppeItem, equipItem, aggregateEquipmentStats, createEquipmentItem, EQUIPMENT_SLOTS } from "./equipment";
import { createHeroModel } from "./heroModel";
import { allocateClasslessStat, purchaseClasslessNode } from "./classlessProgression";
import { classlessRecruitCost } from "./config";

export const CAMPAIGN_STRATEGIES = Object.freeze([
  "balanced", "equipment-first", "hero-first", "defense-first",
  "economy-first", "poor", "optimized",
]);

export function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (1664525 * value + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

// Explicit gear-only counterfactuals. Each case gets the same fresh classless
// hero and production Engine; the listed catalog items are the only scenario
// condition granted, and no campaign resource/reward is fabricated.
export function runEquipmentCounterfactuals(seed = 1) {
  const cases = {
    "no-equipment": [],
    "weapon-only": ["PrimaryWeapon"],
    "armor-only": ["Chest"],
    "weapon-and-armor": ["PrimaryWeapon", "Chest"],
    "full-available-equipment": [...EQUIPMENT_SLOTS],
  };
  return Object.entries(cases).map(([configuration, slots]) => {
    const rng = seededRandom(seed);
    const hero = createHeroModel({ id: `equipment-counterfactual-${configuration}` });
    const state = createNewState();
    state.heroes = [hero];
    state.vault = slots.map((slot) => ({ ...createEquipmentItem(1, slot, rng, "counterfactual"), id: `cf-${configuration}-${slot}` }));
    for (const item of [...state.vault]) equipItem(state, 0, item.id);
    const engine = new Engine({ getContext: () => null }, state, { enemies: [], total: 1 });
    const runtimeHero = engine.heroes[0];
    return {
      configuration,
      slots: [...slots],
      attack: runtimeHero.d.attack,
      defense: runtimeHero.d.defense,
      maxHp: runtimeHero.d.maxHp,
      critChance: runtimeHero.d.critChance,
      critMultiplier: runtimeHero.d.critMult,
      damageFrom100: engine._classlessReducedDamage(runtimeHero, 100),
      equipmentBonuses: aggregateEquipmentStats(hero.equipment),
      storedBaseStats: { ...hero.combat.stats },
    };
  });
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const heroHp = (hero) => hero.cls ? hero.hp : hero.combat.hp;
const mean = (items, key) => items.length ? items.reduce((s, item) => s + item[key], 0) / items.length : 0;

function spendPrep(state, strategy, rng, prepSeconds) {
  const beforeGold = state.gold;
  const beforeStone = state.stone;
  const beforeMetal = state.metal;
  // Explicit simulation condition: no idle time before W1; ten minutes pass
  // between later waves using the production recovery/economy implementation.
  if (prepSeconds > 0) produce(state, prepSeconds);
  const productionGold = state.gold - beforeGold;
  const productionStone = state.stone - beforeStone;
  const productionMetal = state.metal - beforeMetal;
  const spending = {};
  const tracked = (category, fn) => {
    const gold = state.gold, stone = state.stone;
    const result = fn();
    spending[category] = spending[category] || { gold: 0, stone: 0 };
    spending[category].gold += Math.max(0, gold - state.gold);
    spending[category].stone += Math.max(0, stone - state.stone);
    return result;
  };
  const recruit = () => tracked("recruitment", () => recruitHero(state));
  const tower = () => tracked("towers", () => buildTower(state, "archer", 140, 360));
  const gear = () => {
    ensureShoppe(state, state.wave * 600000, rng);
    const index = state.heroes.findIndex((hero) => !hero.cls && hero.combat);
    const hero = state.heroes[index];
    if (index < 0) return false;
    const score = (item) => Object.entries(item?.stats || {}).reduce((sum, [key, value]) =>
      sum + Number(value || 0) * (key === "maxHP" ? 0.1 : key === "critChance" || key === "critDamage" ? 0.5 : 1), 0);
    const compatible = (item) => item && EQUIPMENT_SLOTS.includes(item.slot);
    const betterOwned = state.vault.map((item, vaultIndex) => ({ item, vaultIndex }))
      .filter(({ item }) => compatible(item) && score(item) > score(hero.equipment?.[item.slot]))
      .sort((a, b) => score(b.item) - score(a.item))[0];
    if (betterOwned) return equipItem(state, index, betterOwned.item.id);

    const indexed = (state.shoppe.inventory || []).map((item, shopIndex) => ({ item, shopIndex }))
      .filter(({ item }) => compatible(item) && score(item) > score(hero.equipment?.[item.slot]))
      .sort((a, b) => (score(b.item) - score(hero.equipment?.[b.item.slot])) - (score(a.item) - score(hero.equipment?.[a.item.slot])))[0];
    if (!indexed || !tracked("equipment", () => buyShoppeItem(state, indexed.shopIndex))) return false;
    const purchased = state.vault[state.vault.length - 1];
    return equipItem(state, index, purchased.id);
  };
  const worker = () => {
    return tracked("workers", () => buyWorker(state, "gold"));
  };
  const spendUntilBlocked = (fn, count = 1) => { for (let i = 0; i < count; i += 1) if (!fn()) break; };
  if (strategy === "hero-first") { spendUntilBlocked(recruit); }
  else if (strategy === "equipment-first") { spendUntilBlocked(gear); }
  else if (strategy === "defense-first") {
    if (!state.towers.length) tower();
    if (!state.buildings?.guild) tracked("buildingUpgrades", () => upgradeBuilding(state, "guild"));
    const primaryBarricade = state.barricades?.[2];
    if (primaryBarricade?.maxHp <= 0) tracked("barricades", () => buyBarricade(state, 2, Math.min(200, state.gold)));
    else if (primaryBarricade?.hp <= 0) tracked("barricades", () => replaceBarricade(state, 2));
    else if (primaryBarricade?.hp > 0 && primaryBarricade.hp < primaryBarricade.maxHp) tracked("repairs", () => repairBarricade(state, 2));
    if (state.towers.some((entry) => entry.pending > 0)) tracked("towerUpgrades", () => upgradeTower(state, state.towers.findIndex((entry) => entry.pending > 0)));
    state.towers.forEach((entry, index) => {
      if (entry.level >= 3 && !entry.specializations?.[3]) chooseTowerSpecialization(state, index, 3, "deadeye");
      if (entry.level >= 5 && !entry.specializations?.[5]) chooseTowerSpecialization(state, index, 5, "farshot");
      if (entry.ammo < entry.maxAmmo) tracked("resupply", () => resupplyTower(state, index));
    });
    tracked("buildingUpgrades", () => upgradeBuilding(state, "tavern"));
    for (const id of Object.keys(state.buildings || {})) {
      const building = state.buildings[id];
      if (building.hp < building.maxHp) tracked("repairs", () => repairBuilding(state, id));
    }
    state.towers.forEach((entry, index) => { if (entry.hp < entry.maxHp) tracked("repairs", () => repairTower(state, index)); });
    if (state.castleHp < state.castleMaxHp) tracked("repairs", () => repairCastle(state));
  }
  else if (strategy === "economy-first") {
    tracked("buildingUpgrades", () => upgradeBuilding(state, "mine"));
    if (state.buildings?.mine?.hp < state.buildings?.mine?.maxHp) tracked("repairs", () => repairBuilding(state, "mine"));
    if (state.gold >= 100) spendUntilBlocked(worker);
  }
  else if (strategy === "poor") {
    // Deliberately weak but legal choices: spend on shop gear before building
    // up the roster or defenses, even when the slot is already occupied.
    if (state.castleHp < state.castleMaxHp) tracked("repairs", () => repairCastle(state));
    spendUntilBlocked(gear);
  } else if (strategy === "optimized") {
    // Prioritize inexpensive defense before recruiting; then buy the strongest
    // affordable progression opportunity actually exposed by production APIs.
    if (!state.towers.length) tower();
    if (state.gold >= classlessRecruitCost(state.heroes.length)) recruit();
    if (state.towers.some((entry) => entry.pending > 0)) tracked("towerUpgrades", () => upgradeTower(state, 0));
    state.towers.forEach((entry, index) => {
      if (entry.level >= 3 && !entry.specializations?.[3]) chooseTowerSpecialization(state, index, 3, "deadeye");
      if (entry.level >= 5 && !entry.specializations?.[5]) chooseTowerSpecialization(state, index, 5, "farshot");
      if (entry.ammo < entry.maxAmmo) tracked("resupply", () => resupplyTower(state, index));
    });
    spendUntilBlocked(gear);
  } else {
    if (state.gold >= classlessRecruitCost(state.heroes.length)) recruit();
    if (!state.towers.length && state.gold > 300) tower();
    spendUntilBlocked(gear);
  }

  // Spend earned classless AP/SP through the production progression rules.
  for (const hero of state.heroes) {
    while ((hero.progression?.sp || 0) > 0) {
      const result = allocateClasslessStat(hero, "attack");
      if (!result.ok) break;
      hero.combat = result.hero.combat;
      hero.progression = result.hero.progression;
    }
    const candidates = strategy === "defense-first" ? ["W1", "W2", "P1", "V1"] : ["V1", "P1", "W1", "S1", "W2"];
    for (const node of candidates) {
      const result = purchaseClasslessNode(hero, node);
      if (result.ok) { hero.progression = result.progression; break; }
    }
  }
  const goldBeforeUpkeep = state.gold, stoneBeforeUpkeep = state.stone;
  chargeUpkeep(state);
  spending.upkeep = { gold: Math.max(0, goldBeforeUpkeep - state.gold), stone: Math.max(0, stoneBeforeUpkeep - state.stone) };
  return {
    goldSpent: Object.values(spending).reduce((sum, item) => sum + item.gold, 0),
    stoneSpent: Object.values(spending).reduce((sum, item) => sum + item.stone, 0),
    spending,
    productionGold: Math.max(0, productionGold), productionStone: Math.max(0, productionStone),
    productionMetal: Math.max(0, productionMetal),
  };
}

function runWave(state, waveNumber, rng) {
  state.wave = waveNumber;
  const wave = buildWave(state, rng);
  const before = clone(state);
  const sim = clone(state);
  const oldRandom = Math.random;
  Math.random = rng;
  let engine;
  try {
    engine = new Engine({ getContext: () => null }, sim, wave);
    const damageBySource = {};
    const originalApplyHit = engine._applyHit.bind(engine);
    engine._applyHit = (projectile) => {
      const target = projectile?.target;
      const hpBefore = Math.max(0, Number(target?.hp) || 0);
      const handled = originalApplyHit(projectile);
      const dealt = Math.max(0, hpBefore - Math.max(0, Number(target?.hp) || 0));
      if (dealt > 0) damageBySource[projectile.sourceId] = (damageBySource[projectile.sourceId] || 0) + dealt;
      return handled;
    };
    const towerKillCounts = {};
    const originalKill = engine._killEnemy.bind(engine);
    engine._killEnemy = (enemy, sourceId, silent) => {
      if (String(sourceId || "").startsWith("T")) towerKillCounts[sourceId] = (towerKillCounts[sourceId] || 0) + 1;
      return originalKill(enemy, sourceId, silent);
    };
    while (!engine.ended && engine.time < 1800) engine.update(0.1);
    engine._campaignDamageBySource = damageBySource;
    engine._campaignTowerKillCounts = towerKillCounts;
  } finally { Math.random = oldRandom; }
  const result = {
    victory: engine.ended && engine.spawnQueue.length === 0 && engine.active.length === 0 && engine.heroes.some((hero) => hero.alive),
    reason: engine.ended ? "ended" : "timeout", killed: engine.killed,
    total: wave.total, castleEscaped: engine.castleEscaped,
    xpGains: engine.xpGains,
  };
  const staged = stageBattleCompletion({ state: before, sim, result, heroIds: state.heroes.map((hero) => hero.cls ? hero.id : hero.identity.id), waveNumber });
  const completed = clone(before);
  staged.applyToDraft(completed);
  const damageByHero = engine.heroes.map((hero, index) => Math.max(0,
    heroHp(before.heroes[index]) - Math.max(0, hero.ref.hp)));
  const row = {
    wave: waveNumber, clear: staged.victory, seconds: +engine.time.toFixed(2), deaths: engine.heroes.filter((hero) => !hero.alive).length,
    enemyCount: wave.total, enemyHp: wave.enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0),
    enemyDamage: +wave.enemies.reduce((sum, enemy) => sum + enemy.damage, 0).toFixed(2),
    enemyComposition: wave.enemies.reduce((counts, enemy) => { counts[enemy.type] = (counts[enemy.type] || 0) + 1; return counts; }, {}),
    enemyHpByType: wave.enemies.reduce((pools, enemy) => { pools[enemy.type] = (pools[enemy.type] || 0) + enemy.maxHp; return pools; }, {}),
    goldEarned: Math.max(0, Math.floor(sim.gold - before.gold)), goldSpent: 0,
    damageTaken: Math.round(damageByHero.reduce((sum, hp) => sum + hp, 0)),
    heroDamageDealt: Math.round(Object.entries(engine._campaignDamageBySource).filter(([source]) => source.startsWith("H")).reduce((sum, [, damage]) => sum + damage, 0)),
    towerDamageDealt: Math.round(Object.entries(engine._campaignDamageBySource).filter(([source]) => source.startsWith("T")).reduce((sum, [, damage]) => sum + damage, 0)),
    towerKills: Object.values(engine._campaignTowerKillCounts).reduce((sum, count) => sum + count, 0),
    heroLevels: state.heroes.map((hero) => hero.progression?.level || hero.level || 1),
    progression: state.heroes.map((hero) => ({ level: hero.progression?.level || hero.level || 1,
      ap: hero.progression?.ap || hero.ap || 0, sp: hero.progression?.sp || hero.sp || 0,
      nodes: [...(hero.progression?.ownedNodeIds || hero.perks || [])] })),
    heroStats: state.heroes.map((hero) => hero.combat?.stats ? { ...hero.combat.stats } : { ...(hero.stats || {}) }),
    derivedHeroStats: engine.heroes.map((hero) => ({ attack: hero.d.attack, defense: hero.d.defense,
      agility: hero.d.agility, intelligence: hero.d.intelligence, maxHp: hero.d.maxHp,
      critChance: hero.d.critChance, critMultiplier: hero.d.critMult })),
    heroHp: state.heroes.map(heroHp), heroCount: state.heroes.length,
    towerCount: state.towers.length, towerHp: state.towers.map((tower) => Math.round(tower.hp)),
    towerLevels: state.towers.map((tower) => tower.level),
    towerSpecializations: state.towers.map((tower) => tower.specializations || {}),
    towerAmmo: state.towers.map((tower) => Math.round(tower.ammo || tower.mana || 0)),
    towerAmmoConsumed: Math.round(before.towers.reduce((sum, tower, index) => sum + Math.max(0,
      (tower?.ammo || tower?.mana || 0) - (sim.towers[index]?.ammo || sim.towers[index]?.mana || 0)), 0)),
    towerXp: Object.values(engine.xpGains.towers || {}).reduce((sum, xp) => sum + xp, 0),
    equipment: state.heroes.map((hero) => Object.entries(hero.equipment || {}).map(([slot, item]) => ({ slot, rarity: item.rarity, level: item.level ?? null, stats: item.stats }))),
    equipmentBonuses: state.heroes.map((hero) => aggregateEquipmentStats(hero.equipment)),
    gearDrops: Math.max(0, completed.vault.length - before.vault.length), gold: Math.floor(completed.gold),
    dropRarities: Object.fromEntries(Object.entries((sim.vault || []).slice(before.vault.length).reduce((counts, item) => {
      counts[item.rarity] = (counts[item.rarity] || 0) + 1; return counts;
    }, {}))),
    stone: Math.floor(completed.stone), metal: Math.floor(completed.metal), castleHp: Math.round(completed.castleHp),
    castleDamage: Math.max(0, Math.round(before.castleHp - completed.castleHp)),
    buildingHp: Object.fromEntries(Object.entries(completed.buildings || {}).map(([id, building]) => [id, Math.round(building.hp || 0)])),
    boss: wave.hasBoss,
  };
  return { state: completed, row };
}

export function runFullCampaign(seed, strategy, maxWaves = 100) {
  if (!CAMPAIGN_STRATEGIES.includes(strategy)) throw new TypeError(`Unknown strategy: ${strategy}`);
  const rng = seededRandom(seed);
  const previousRandom = Math.random;
  const previousNow = Date.now;
  Math.random = rng;
  Date.now = () => 1700000000000 + (Number(seed) || 0);
  try {
  const state = createNewState();
  setClasslessSquad(state);
  state.gold = 500;
  const rows = [];
  let defeatWave = null;
  let firstPurchaseWave = null;
  let boughtRecruit = false;
  let paidRevivalGold = 0;
  let paidRevivalCount = 0;
  for (let wave = 1; wave <= maxWaves; wave += 1) {
    const purchases = spendPrep(state, strategy, rng, wave === 1 ? 0 : 600);
    if (!firstPurchaseWave && purchases.goldSpent + purchases.stoneSpent > 0) firstPurchaseWave = wave;
    let cleared = false;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const battle = runWave(state, wave, rng);
      battle.row.goldSpent = attempt === 1 ? purchases.goldSpent : 0;
      battle.row.stoneSpent = attempt === 1 ? purchases.stoneSpent : 0;
      battle.row.spending = attempt === 1 ? purchases.spending : {};
      battle.row.productionGold = attempt === 1 ? purchases.productionGold : 0;
      battle.row.productionStone = attempt === 1 ? purchases.productionStone : 0;
      battle.row.productionMetal = attempt === 1 ? purchases.productionMetal : 0;
      battle.row.attempt = attempt;
      rows.push(battle.row);
      Object.assign(state, battle.state);
      if (state.heroes.length > 1) boughtRecruit = true;
      if (battle.row.clear) { cleared = true; break; }
      if (attempt === 1 && freeLife(state)) continue;
      // The second failure uses the actual paid hero revival action where
      // affordable, but the lost wave cannot be counted as a clear.
      for (const hero of state.heroes) if (heroHp(hero) <= 0) {
        const goldBeforeRevive = state.gold;
        if (reviveHero(state, hero)) { paidRevivalGold += goldBeforeRevive - state.gold; paidRevivalCount += 1; }
      }
      break;
    }
    if (!cleared) { defeatWave = wave; break; }
  }
  return {
    seed, strategy, waves: rows, clearedWaves: rows.filter((row) => row.clear).length,
    defeatWave, campaignComplete: rows.some((row) => row.wave === maxWaves && row.clear),
    firstPurchaseWave, boughtRecruit, finalGold: Math.floor(state.gold), finalStone: Math.floor(state.stone),
    freeLifeUsed: !!state.freeLifeUsed, paidRevivalGold, paidRevivalCount,
    finalMetal: Math.floor(state.metal), finalCastleHp: Math.round(state.castleHp),
    finalHeroes: state.heroes.map((hero) => ({ level: hero.progression?.level || 1, hp: heroHp(hero), equipment: hero.equipment || {} })),
  };
  } finally {
    Math.random = previousRandom;
    Date.now = previousNow;
  }
}

export function summarizeCampaigns(campaigns) {
  const waveRows = Array.from({ length: 100 }, (_, index) => {
    const wave = index + 1;
    const rows = campaigns.map((campaign) => campaign.waves.filter((row) => row.wave === wave).slice(-1)[0]).filter(Boolean);
    const enemyTypes = [...new Set(rows.flatMap((row) => Object.keys(row.enemyComposition || {})))];
    const enemyComposition = Object.fromEntries(enemyTypes.map((type) => [type,
      +mean(rows.map((row) => ({ count: row.enemyComposition?.[type] || 0 })), "count").toFixed(2)]));
    const enemyHpByType = Object.fromEntries(enemyTypes.map((type) => [type,
      +mean(rows.map((row) => ({ hp: row.enemyHpByType?.[type] || 0 })), "hp").toFixed(1)]));
    return { wave, reached: rows.length, clearRatePct: rows.length ? +(100 * rows.filter((row) => row.clear).length / campaigns.length).toFixed(1) : 0,
      meanEnemyHp: +mean(rows, "enemyHp").toFixed(1), meanEnemyDamage: +mean(rows, "enemyDamage").toFixed(1),
      meanDamageTaken: +mean(rows, "damageTaken").toFixed(1), meanClearSeconds: +mean(rows.filter((row) => row.clear), "seconds").toFixed(1),
      meanHeroDamageDealt: +mean(rows, "heroDamageDealt").toFixed(1), meanTowerDamageDealt: +mean(rows, "towerDamageDealt").toFixed(1),
      meanTowerKills: +mean(rows, "towerKills").toFixed(2), meanTowerXp: +mean(rows, "towerXp").toFixed(1),
      meanTowerAmmoConsumed: +mean(rows, "towerAmmoConsumed").toFixed(1), meanCastleDamage: +mean(rows, "castleDamage").toFixed(1),
      failedAttempts: rows.filter((row) => !row.clear).length, retries: rows.filter((row) => row.attempt > 1).length,
      deaths: rows.reduce((sum, row) => sum + row.deaths, 0), meanGold: +mean(rows, "gold").toFixed(1),
      meanGoldEarned: +mean(rows, "goldEarned").toFixed(1), meanGoldSpent: +mean(rows, "goldSpent").toFixed(1),
      meanProductionGold: +mean(rows, "productionGold").toFixed(1), meanProductionStone: +mean(rows, "productionStone").toFixed(1),
      meanProductionMetal: +mean(rows, "productionMetal").toFixed(1),
      meanHeroes: +mean(rows, "heroCount").toFixed(2), meanTowers: +mean(rows, "towerCount").toFixed(2),
      meanHeroLevel: +mean(rows.map((row) => ({ level: Math.max(0, ...row.heroLevels) })), "level").toFixed(2),
      meanOwnedNodes: +mean(rows.map((row) => ({ count: Math.max(0, ...row.progression.map((entry) => entry.nodes.length)) })), "count").toFixed(2),
      tierThreeNodeOwners: rows.filter((row) => row.progression.some((entry) => entry.nodes.some((node) => ["V3", "V3a", "W3", "P3", "P3a", "S3a", "A3", "A3a", "T2a", "C3", "C3a", "N3", "H3", "F3", "I3"].includes(node)))).length,
      meanHeroAttack: +mean(rows.map((row) => ({ attack: Math.max(0, ...row.heroStats.map((stats) => stats.attack || 0)) })), "attack").toFixed(1),
      meanTowerLevel: +mean(rows.map((row) => ({ level: Math.max(0, ...row.towerLevels) })), "level").toFixed(2),
      enemyComposition, enemyHpByType,
      meanGearDrops: +mean(rows, "gearDrops").toFixed(2), boss: rows.some((row) => row.boss) };
  });
  return { campaigns: campaigns.length, completed: campaigns.filter((campaign) => campaign.campaignComplete).length,
    completionRatePct: +(100 * campaigns.filter((campaign) => campaign.campaignComplete).length / Math.max(1, campaigns.length)).toFixed(1),
    meanWavesCleared: +mean(campaigns, "clearedWaves").toFixed(2), meanDefeatWave: +mean(campaigns.filter((campaign) => campaign.defeatWave), "defeatWave").toFixed(2),
    meanFirstPurchaseWave: +mean(campaigns.filter((campaign) => campaign.firstPurchaseWave), "firstPurchaseWave").toFixed(2),
    campaignsWithRecruit: campaigns.filter((campaign) => campaign.boughtRecruit).length,
    freeLivesUsed: campaigns.filter((campaign) => campaign.freeLifeUsed).length,
    paidRevivalCount: campaigns.reduce((sum, campaign) => sum + campaign.paidRevivalCount, 0),
    paidRevivalGold: campaigns.reduce((sum, campaign) => sum + campaign.paidRevivalGold, 0),
    meanFinalGold: +mean(campaigns, "finalGold").toFixed(1), meanFinalStone: +mean(campaigns, "finalStone").toFixed(1),
    waveRows };
}
