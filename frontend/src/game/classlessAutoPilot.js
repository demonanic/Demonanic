import { CANONICAL_NODES, purchaseClasslessNode } from "./classlessProgression";

const FOCUS_BRANCHES = Object.freeze(["Vanguard", "Warden", "Precision", "Shadowcraft", "Tactics"]);

function stableIndex(value, length) {
  let hash = 2166136261;
  for (const character of String(value || "hero")) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % length;
}

export function chooseAutoBuildFocus(hero) {
  const saved = hero?.autonomy?.focusBranch;
  if (FOCUS_BRANCHES.includes(saved)) return saved;
  const stats = hero?.combat?.stats || {};
  const attack = Number(stats.attack) || 10;
  const defense = Number(stats.defense) || 10;
  const agility = Number(stats.agility) || 10;
  const crit = Number(hero?.combat?.basicAttack?.criticalChance) || 0;
  if ((hero?.equippedSpells || []).length || (hero?.spellbook || []).length) return "Tactics";
  if (defense >= attack + 2 && defense >= agility) return "Warden";
  if (agility >= attack + 2 && agility > defense) return "Shadowcraft";
  if (crit >= 0.1) return "Precision";
  if (attack >= defense + 2) return "Vanguard";
  return FOCUS_BRANCHES[stableIndex(hero?.identity?.id, FOCUS_BRANCHES.length)];
}

function chooseSpStat(focus) {
  if (focus === "Warden") return ["defense", "attack", "agility", "intelligence"];
  if (focus === "Shadowcraft") return ["agility", "attack", "defense", "intelligence"];
  if (focus === "Tactics") return ["intelligence", "defense", "attack", "agility"];
  return ["attack", "defense", "agility", "intelligence"];
}

// Automatic point spending is deterministic and only purchases nodes with
// registered runtime effects. Focus is saved as a build specialization, not
// a class or an eligibility key.
export function autoManageClasslessHero(hero) {
  if (!hero || hero.cls || !hero.identity?.id || !hero.combat || !hero.progression) return hero;
  const focusBranch = chooseAutoBuildFocus(hero);
  let next = {
    ...hero,
    autonomy: { ...(hero.autonomy || {}), focusBranch },
    combat: { ...hero.combat, stats: { ...(hero.combat.stats || {}) } },
    progression: {
      ...hero.progression,
      ownedNodeIds: [...(hero.progression.ownedNodeIds || [])],
    },
  };

  const statOrder = chooseSpStat(focusBranch);
  while (next.progression.sp > 0) {
    const stat = statOrder.find((key) => Number.isInteger(next.combat.stats[key]));
    if (!stat) break;
    next.combat.stats[stat] += 1;
    next.progression.sp -= 1;
  }

  const orderedNodes = [
    ...CANONICAL_NODES.filter((node) => node.branch === focusBranch),
    ...CANONICAL_NODES.filter((node) => node.branch !== focusBranch),
  ];
  let madePurchase = true;
  while (next.progression.ap > 0 && madePurchase) {
    madePurchase = false;
    for (const node of orderedNodes) {
      const result = purchaseClasslessNode(next, node.id);
      if (!result.ok) continue;
      next = { ...next, progression: result.progression };
      madePurchase = true;
      break;
    }
  }
  return next;
}
