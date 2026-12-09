import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Backpack, Coins, ShoppingBag, Trash2, Shield, Swords, Wind, Brain, Heart, TrendingUp, TrendingDown, Minus } from "lucide-react";
import { useGame } from "@/context/GameProvider";
import { NeonButton, SectionTitle, TopResourceHUD } from "@/components/ui-kit";
import * as C from "@/game/config";
import {
  EQUIPMENT_RARITIES,
  EQUIPMENT_SLOTS,
  EQUIPMENT_SLOT_LABELS,
  QUICK_SLOT_COUNT,
  QUICK_SLOT_LABELS,
  ensureShoppe,
  formatEquipmentStats,
  equipmentTemperingCost,
  equipmentTemperingLevel,
  EQUIPMENT_TEMPERING,
  temperedEquipmentStats,
  temperEquipment,
  buyShoppeItem,
  sellItem,
  destroyItem,
  secondaryTypeMatchesHero,
} from "@/game/equipment";
import { equipHeroEquipment, unequipHeroEquipment, heroDerived } from "@/game/logic";
import { classlessEquipmentDerived } from "../game/classlessCombatEffects";
import { SPELL_ELEMENTS, MAGE_SECONDARY_AFFINITY_LEVEL, mageAffinities, mageCanUseSpell, spellIntelligenceRequirement, unlockMageSecondaryAffinity } from "@/game/libraryResearch";

const STAT_ICONS = {
  attack: <Swords size={11} />,
  defense: <Shield size={11} />,
  agility: <Wind size={11} />,
  intelligence: <Brain size={11} />,
  endurance: <Heart size={11} />,
  maxHP: <Heart size={11} />,
};

function formatTime(ms) {
  if (ms <= 0) return "refreshing...";
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m ${s}s`;
}

const COMPARISON_STATS = [
  ["attack", "ATK"], ["defense", "DEF"], ["agility", "AGI"],
  ["intelligence", "INT"], ["maxHP", "HP"], ["critChance", "CRIT%"], ["critDamage", "CRIT DMG"],
];

function itemPower(stats = {}) {
  // Readable heuristic for quick comparison, not a replacement for class-specific combat simulation.
  return (stats.attack || 0) * 1.5 + (stats.defense || 0) * 1.25
    + (stats.agility || 0) + (stats.intelligence || 0)
    + (stats.maxHP || 0) / 10 + (stats.critChance || 0) * 2
    + (stats.critDamage || 0) * 0.5;
}

function ItemComparison({ item, equipped }) {
  if (!equipped) {
    return <div className="mt-2 flex items-center gap-1.5 rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-1.5 text-emerald-300">
      <TrendingUp size={13} /><span className="font-mono-g text-[9px]">Fills empty slot</span>
    </div>;
  }
  const itemStats = temperedEquipmentStats(item);
  const equippedStats = temperedEquipmentStats(equipped);
  const keys = COMPARISON_STATS.filter(([key]) => (itemStats[key] || 0) !== (equippedStats[key] || 0));
  const delta = itemPower(itemStats) - itemPower(equippedStats);
  const positive = delta > 0.001;
  const negative = delta < -0.001;
  const Icon = positive ? TrendingUp : negative ? TrendingDown : Minus;
  const tone = positive ? "text-emerald-300 border-emerald-400/30 bg-emerald-500/10" : negative ? "text-rose-300 border-rose-400/30 bg-rose-500/10" : "text-slate-300 border-white/15 bg-white/5";
  return <div className={"mt-2 rounded-md border px-2 py-1.5 " + tone} data-testid="equipment-comparison">
    <div className="flex items-center gap-1.5 font-mono-g text-[9px] font-bold">
      <Icon size={13} />
      {positive ? "LIKELY UPGRADE" : negative ? "LIKELY WEAKER" : "SIMILAR POWER"}
    </div>
    {keys.length > 0 && <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1">
      {keys.map(([key, label]) => {
        const d = (itemStats[key] || 0) - (equippedStats[key] || 0);
        return <span key={key} className={"font-mono-g text-[8px] " + (d > 0 ? "text-emerald-200" : "text-rose-200")}>
          {label} {d > 0 ? "+" : ""}{Number.isInteger(d) ? d : d.toFixed(1)}
        </span>;
      })}
    </div>}
    <div className="font-mono-g text-[7px] opacity-60 mt-1">Estimated from item stats · compare class and playstyle too</div>
  </div>;
}

function TemperingControls({ item, gold, metal, onTemper, compact = false }) {
  const level = equipmentTemperingLevel(item);
  if (level === null) return <div className="font-mono-g text-[8px] text-rose-300">INVALID TEMPERING DATA</div>;
  const cost = equipmentTemperingCost(item);
  const nextLevel = level + 1;
  const preview = level < EQUIPMENT_TEMPERING.maxLevel
    ? formatEquipmentStats(temperedEquipmentStats({ ...item, temperingLevel: nextLevel }))
    : [];
  return (
    <div className={`rounded border border-cyan-400/15 bg-cyan-500/5 p-2 ${compact ? "mt-1" : "mt-2"}`}>
      <div className="flex items-center justify-between font-mono-g text-[8px]">
        <span className="text-cyan-200">TEMPER {level}/{EQUIPMENT_TEMPERING.maxLevel}</span>
        {cost && <span className="text-slate-400">NEXT {cost.gold}G · {cost.metal}M</span>}
      </div>
      {preview.length > 0 && <div className="font-mono-g text-[8px] text-slate-400 mt-1">Next stats: {preview.join(" · ")}</div>}
      {onTemper && cost && <button
        disabled={gold < cost.gold || metal < cost.metal}
        onClick={onTemper}
        className="mt-1 w-full rounded border border-cyan-300/30 px-2 py-1 font-mono-g text-[8px] text-cyan-100 disabled:opacity-35"
      >TEMPER · {cost.gold}G + {cost.metal}M</button>}
      {!cost && <div className="font-mono-g text-[8px] text-emerald-300 mt-1">MAX TEMPER REACHED</div>}
    </div>
  );
}

function ItemCard({ item, action, actionLabel, actionDisabled = false, actionHint = "", secondaryAction, secondaryLabel, equipped, temperAction, gold, metal }) {
  const rarity = EQUIPMENT_RARITIES[item.rarity] || EQUIPMENT_RARITIES.E1;
  return (
    <div className="glass-card rounded-xl p-3 border" style={{ borderColor: rarity.color + "55" }}>
      <div className="flex items-start gap-2">
        <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
          style={{ color: rarity.color, border: `1px solid ${rarity.color}66`, background: rarity.color + "12", boxShadow: `0 0 12px ${rarity.color}22` }}>
          <span className="font-display font-black">{rarity.short}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-display font-bold text-sm truncate" style={{ color: rarity.color }}>{item.name}</div>
          <div className="font-mono-g text-[9px] text-slate-500">{rarity.name} · {EQUIPMENT_SLOT_LABELS[item.slot] || item.slot}</div>
          <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1">
            {formatEquipmentStats(temperedEquipmentStats(item)).map((stat) => (
              <span key={stat} className="font-mono-g text-[9px] text-slate-300">{stat}</span>
            ))}
          </div>
        </div>
      </div>
      <TemperingControls item={item} gold={gold} metal={metal} onTemper={temperAction} />
      <ItemComparison item={item} equipped={equipped} />
      <div className="flex gap-1.5 mt-2">
        {action && <NeonButton color="cyan" className="!px-2 !py-2 !text-[9px] flex-1" onClick={action} disabled={actionDisabled}>{actionLabel}</NeonButton>}
        {secondaryAction && <NeonButton color="yellow" className="!px-2 !py-1 !text-[9px]" onClick={secondaryAction}>{secondaryLabel}</NeonButton>}
      </div>
      {actionDisabled && actionHint && <div className="font-mono-g text-[8px] text-amber-200/80 mt-1">{actionHint}</div>}
    </div>
  );
}

function EquipmentSlots({ hero, onUnequip, onTemper, gold, metal }) {
  return (
    <>
    <div className="grid grid-cols-2 gap-1.5">
      {EQUIPMENT_SLOTS.map((slot) => {
        const item = hero.equipment?.[slot];
        const rarity = item ? EQUIPMENT_RARITIES[item.rarity] : null;
        return (
          <div key={slot} className="rounded-lg border border-white/10 bg-black/30 p-2 min-w-0">
            <div className="font-mono-g text-[8px] text-slate-500 uppercase tracking-wider">{EQUIPMENT_SLOT_LABELS[slot]}</div>
            {item ? (
              <>
                <div className="font-mono-g text-[9px] truncate mt-0.5" style={{ color: rarity?.color }}>{item.name}</div>
                <TemperingControls item={item} gold={gold} metal={metal} onTemper={() => onTemper(item)} compact />
                <button onClick={() => onUnequip(slot)} className="font-mono-g text-[8px] text-rose-400 mt-1">UNEQUIP</button>
              </>
            ) : (
              <div className="font-mono-g text-[9px] text-slate-700 mt-0.5">EMPTY</div>
            )}
          </div>
        );
      })}
    </div>
    <div className="mt-3">
      <div className="font-mono-g text-[9px] text-slate-500 uppercase tracking-wider mb-1.5">Quick Slots · {QUICK_SLOT_COUNT}</div>
      <div className="grid grid-cols-3 gap-1.5">
        {QUICK_SLOT_LABELS.map((label, index) => {
          const item = hero.quickSlots?.[index] || null;
          return (
            <div key={label} className="rounded-lg border border-yellow-400/15 bg-black/30 p-2 min-h-[48px]">
              <div className="font-mono-g text-[8px] text-yellow-500/70">{label}</div>
              <div className="font-mono-g text-[9px] truncate mt-0.5 text-slate-600">{item?.name || "EMPTY"}</div>
            </div>
          );
        })}
      </div>
      <div className="font-mono-g text-[8px] text-slate-600 mt-1">Three per-hero quick-use slots. Consumable assignment will populate these slots when consumables are available.</div>
    </div>
    </>
  );
}

export default function Armory() {
  const { state, mutate, setScreen, saveNow } = useGame();
  const [tab, setTab] = useState("vault");
  const [targetHeroId, setTargetHeroId] = useState("");
  const [slotFilter, setSlotFilter] = useState("all");
  const [spellMageId, setSpellMageId] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    mutate((s) => { ensureShoppe(s); });
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state?.shoppe?.nextRefreshAt && now >= state.shoppe.nextRefreshAt) {
      mutate((s) => { ensureShoppe(s, now); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, state?.shoppe?.nextRefreshAt]);

  if (!state) return null;

  const heroes = state.heroes || [];
  const bench = state.bench || [];
  const targetHeroes = [...heroes, ...bench];
  const spellHeroes = [...heroes, ...(state.bench || [])].filter((item) => item?.identity?.id || item?.id);
  const spellMage = spellHeroes.find((item) => (item.identity?.id || item.id) === spellMageId) || spellHeroes[0] || null;
  const spellMageAffinities = mageAffinities(spellMage);

  const hero = targetHeroes.find((item) => (item.identity?.id || item.id) === targetHeroId) || targetHeroes[0];
  const heroId = hero?.identity?.id || hero?.id || "";
  const heroName = hero?.identity?.name || hero?.name || (hero?.cls ? C.HERO_CLASSES[hero.cls]?.name : "Hero") || "Hero";
  const classless = !!hero && !hero.cls && !!hero.combat;
  const d = hero ? (classless ? classlessEquipmentDerived(hero) : heroDerived(hero)) : null;

  const vault = state.vault || [];
  const shopItems = state.shoppe?.inventory || [];
  const remaining = (state.shoppe?.nextRefreshAt || 0) - now;

  const act = (fn, success, fail = "Cannot complete that action") => {
    mutate((s) => {
      if (!fn(s)) {
        toast.error(fail);
        return;
      }
      if (success) toast.success(success);
    });
  };

  const equip = (item) => {
    if (!hero) return;
    let targetSlot = item.slot;
    if (item.slot === "Ring1" && hero.equipment?.Ring1 && !hero.equipment?.Ring2) targetSlot = "Ring2";
    act((s) => equipHeroEquipment(s, heroId, item.id, targetSlot), `${item.name} equipped to ${heroName}`, "Could not equip item");
  };

  const sell = (item) => act((s) => sellItem(s, item.id), `Sold for ${item.sellValue}g`);
  const temper = (item) => act(
    (s) => temperEquipment(s, item.id),
    `${item.name} tempered`,
    "Tempering unavailable or insufficient Gold/Metal"
  );
  const destroy = (item) => {
    if (!window.confirm(`Destroy ${item.name}? This cannot be undone.`)) return;
    act((s) => destroyItem(s, item.id), "Item destroyed");
  };

  const buy = (index, item) => act(
    (s) => buyShoppeItem(s, index),
    `${item.name} purchased`,
    `Need ${item.buyPrice}g`
  );

  const slotItems = slotFilter === "all" ? vault : vault.filter((item) => item.slot === slotFilter);

  // Compare against the slot the equip action will actually replace.
  // Ring I items use Ring II when Ring I is occupied and Ring II is free.
  const comparisonItemForHero = (item, targetHero = hero) => {
    if (!targetHero || !item) return null;
    let targetSlot = item.slot;
    if (item.slot === "Ring1" && targetHero.equipment?.Ring1 && !targetHero.equipment?.Ring2) {
      targetSlot = "Ring2";
    }
    return targetHero.equipment?.[targetSlot] || null;
  };

  return (
    <div className="h-full w-full flex flex-col">
      <header className="p-3 flex items-center gap-2 border-b border-white/10 flex-wrap">
        <NeonButton color="cyan" onClick={() => { saveNow(); setScreen("prep"); }} data-testid="armory-back"><ArrowLeft size={14} /></NeonButton>
        <TopResourceHUD state={state} compact />
        <div className="ml-auto flex items-center gap-2 font-mono-g text-[10px] text-yellow-300">
          <Coins size={13} />{Math.floor(state.gold).toLocaleString()}g
        </div>
      </header>

      <div className="px-3 pt-3">
        <SectionTitle color="magenta">Kingdom Armory · Equipment Inventory</SectionTitle>
        <p className="font-mono-g text-[9px] text-slate-500 mt-1">
          The community Vault receives enemy drops. During preparation, equip, sell, or destroy gear. The Kingdom Shoppe rotates every 2 hours.
        </p>

        <div className="flex gap-1.5 mt-3">
          <button onClick={() => setTab("vault")} className={`flex-1 rounded-lg border p-2 font-mono-g text-[10px] ${tab === "vault" ? "border-cyan-400 bg-cyan-500/15 text-cyan-300" : "border-white/10 text-slate-500"}`} data-testid="armory-vault-tab">
            <Backpack size={12} className="inline mr-1" /> INVENTORY / VAULT ({vault.length})
          </button>
          <button onClick={() => setTab("shoppe")} className={`flex-1 rounded-lg border p-2 font-mono-g text-[10px] ${tab === "shoppe" ? "border-yellow-400 bg-yellow-500/15 text-yellow-300" : "border-white/10 text-slate-500"}`} data-testid="armory-shoppe-tab">
            <ShoppingBag size={12} className="inline mr-1" /> SHOPPE ({shopItems.length})
          </button>
          <button onClick={() => setTab("spells")} className={`flex-1 rounded-lg border p-2 font-mono-g text-[10px] ${tab === "spells" ? "border-fuchsia-400 bg-fuchsia-500/15 text-fuchsia-200" : "border-white/10 text-slate-500"}`} data-testid="armory-spells-tab">
            <Brain size={12} className="inline mr-1" /> SPELLS
          </button>
        </div>
      </div>

      {tab === "spells" ? (
        <div className="flex-1 overflow-y-auto thin-scroll p-3">
          <div className="glass-card rounded-xl p-3 border border-fuchsia-400/25">
            <SectionTitle color="magenta">Hero Spellbooks</SectionTitle>
            <p className="font-mono-g text-[10px] text-slate-400 mt-1">Each hero owns their research. Equip up to 4 spells; affinity and Intelligence requirements apply in battle.</p>
            {spellHeroes.length === 0 ? <p className="mt-3 font-mono-g text-xs text-slate-500">No heroes in your squad or roster.</p> : <>
              <div className="flex gap-1.5 mt-3 flex-wrap">
                {spellHeroes.map((item) => { const id = item.identity?.id || item.id; return <button key={id} onClick={() => setSpellMageId(id)} className={`rounded border px-2 py-1.5 font-mono-g text-[9px] ${(spellMage?.identity?.id || spellMage?.id) === id ? "border-fuchsia-300 bg-fuchsia-500/15 text-fuchsia-200" : "border-white/10 text-slate-400"}`}>{item.identity?.name || item.name} L{item.progression?.level || item.level || 1}</button>; })}
              </div>
              {spellMage && <>
                <div className="mt-3 rounded bg-black/30 p-2 font-mono-g text-[10px] text-slate-300">
                  <div>PRIMARY: <span className="text-fuchsia-200">{spellMage.primaryAffinity?.toUpperCase()}</span>{spellMage.secondaryAffinity ? " · SECONDARY: " + spellMage.secondaryAffinity.toUpperCase() : ""}</div>
                  <div>INTELLIGENCE: {spellMage.stats?.intelligence || spellMage.combat?.stats?.intelligence || 10} · EQUIPPED: {(spellMage.equippedSpells || []).length}/4</div>
                </div>
                {!spellMage.secondaryAffinity && (spellMage.level || spellMage.progression?.level || 1) >= MAGE_SECONDARY_AFFINITY_LEVEL && <div className="mt-3">
                  <div className="font-mono-g text-[9px] text-slate-400 mb-1">UNLOCK SECONDARY AFFINITY</div>
                  <div className="grid grid-cols-3 gap-1">{SPELL_ELEMENTS.filter((element) => element !== spellMage.primaryAffinity).map((element) => <button key={element} onClick={() => mutate((s) => { const target = [...(s.heroes || []), ...(s.bench || [])].find((h) => (h.identity?.id || h.id) === (spellMage.identity?.id || spellMage.id)); const result = unlockMageSecondaryAffinity(target, element); if (result.ok) toast.success(element.toUpperCase() + " affinity unlocked"); else toast.error("Cannot unlock affinity"); })} className="rounded border border-fuchsia-400/25 bg-fuchsia-500/5 p-1.5 font-mono-g text-[8px] text-fuchsia-200">{element.toUpperCase()}</button>)}</div>
                </div>}
                <div className="mt-3 font-display font-bold text-sm text-fuchsia-100">KNOWN SPELLS ({spellMage.spellbook?.length || 0})</div>
                {!spellMage.spellbook?.length ? <p className="mt-1 font-mono-g text-[10px] text-slate-500">No researched spells. Choose this hero in the Library to create one.</p> : spellMage.spellbook.map((spell) => {
                  const equipped = (spellMage.equippedSpells || []).includes(spell.id);
                  const compatible = mageCanUseSpell(spellMage, spell);
                  const atCapacity = (spellMage.equippedSpells || []).length >= 4;
                  return <div key={spell.id} className="mt-2 rounded border border-fuchsia-400/15 bg-black/25 p-2">
                    <div className="font-display font-bold text-sm text-fuchsia-100">{spell.name}</div>
                    <div className="font-mono-g text-[9px] text-slate-400 mt-1">{spell.element?.toUpperCase()} · {spell.effect?.toUpperCase()} · INT {spellIntelligenceRequirement(spell)} required · {spell.manaCost || spell.baseMana} mana</div>
                    <p className="font-mono-g text-[9px] text-slate-500 mt-1">{spell.description}</p>
                    {!compatible && <div className="font-mono-g text-[9px] text-rose-300 mt-1">Currently incompatible with this hero's affinity or Intelligence.</div>}
                    <button disabled={!compatible || (!equipped && atCapacity)} onClick={() => mutate((s) => { const target = [...(s.heroes || []), ...(s.bench || [])].find((h) => (h.identity?.id || h.id) === (spellMage.identity?.id || spellMage.id)); if (!target) return; target.equippedSpells = Array.isArray(target.equippedSpells) ? target.equippedSpells : []; if (target.equippedSpells.includes(spell.id)) target.equippedSpells = target.equippedSpells.filter((id) => id !== spell.id); else if (target.equippedSpells.length < 4) target.equippedSpells.push(spell.id); })} className="mt-2 w-full rounded border border-fuchsia-400/40 bg-fuchsia-500/10 px-2 py-2 font-mono-g text-[9px] text-fuchsia-100 disabled:opacity-40">{equipped ? "UNEQUIP SPELL" : atCapacity ? "LOADOUT FULL (4/4)" : "EQUIP SPELL"}</button>
                  </div>;
                })}
              </>}
            </>}
          </div>
        </div>
      ) : tab === "vault" ? (
        <div className="flex-1 overflow-y-auto thin-scroll p-3">
          {hero && (
            <div className="glass-card rounded-xl p-3 mb-3 border border-fuchsia-400/20">

              <div className="font-mono-g text-[9px] uppercase tracking-wider text-slate-400 mb-2">Choose who receives gear</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mb-3" role="group" aria-label="Choose equipment recipient">
                {targetHeroes.map((target, i) => {
                  const id = target.identity?.id || target.id;
                  const name = target.identity?.name || target.name || (target.cls ? C.HERO_CLASSES[target.cls]?.name : "Hero") || "Hero";
                  const level = target.progression?.level || target.level || 1;
                  const roster = i < heroes.length ? "SQUAD" : "BENCH";
                  return <button type="button" key={id} onClick={() => setTargetHeroId(id)} aria-pressed={heroId === id}
                    data-testid={`armory-target-${id}`}
                    className={`min-h-12 rounded-lg border px-2 py-1.5 text-left ${heroId === id ? "border-fuchsia-400 bg-fuchsia-500/15" : "border-white/10 bg-black/20"}`}>
                    <span className={`block truncate font-display text-xs font-bold ${heroId === id ? "text-fuchsia-200" : "text-slate-300"}`}>{name}</span>
                    <span className="font-mono-g text-[8px] text-slate-500">{roster} · LV {level} · {Object.values(target.equipment || {}).filter(Boolean).length} ITEMS</span>
                  </button>;
                })}
              </div>
              <div className="grid grid-cols-[1.2fr_1fr] gap-2">
                <div>
                  <div className="font-mono-g text-[9px] text-slate-500 mb-1">EQUIPPED · {heroName} · {heroId && (heroes.includes(hero) ? "SQUAD" : "BENCH")}</div>
                  <EquipmentSlots hero={hero} onUnequip={(slot) => act((s) => unequipHeroEquipment(s, heroId, slot), "Item moved to Vault")} onTemper={temper} gold={state.gold} metal={state.metal} />

                  <div className="grid grid-cols-2 gap-1 mt-2">
                    {["attack","defense","agility","intelligence", ...(classless ? ["endurance"] : [])].map((key) => (
                      <div key={key} className="font-mono-g text-[9px] text-slate-400 bg-black/25 rounded px-2 py-1 flex justify-between">
                        <span className="flex items-center gap-1">{STAT_ICONS[key]} {key.slice(0,3).toUpperCase()}</span>

                        <b className="text-slate-200">{classless ? d?.[key] : hero.stats[key] + (d?.gear?.[key] || 0)}</b>

                      </div>
                    ))}
                    <div className="font-mono-g text-[9px] text-slate-400 bg-black/25 rounded px-2 py-1 flex justify-between"><span>HP</span><b className="text-slate-200">{Math.round(d?.maxHp || 0)}</b></div>
                    <div className="font-mono-g text-[9px] text-slate-400 bg-black/25 rounded px-2 py-1 flex justify-between"><span>CRIT</span><b className="text-slate-200">{((d?.critChance || C.BASE_CRIT) * 100).toFixed(1)}%</b></div>
                  </div>
                </div>
                <div className="rounded-lg border border-white/5 bg-black/20 p-2">

                  <div className="font-mono-g text-[8px] text-slate-500">SECONDARY WEAPON TYPE</div>
                  <div className="font-mono-g text-[10px] text-slate-300 mt-1">{hero.equipment?.SecondaryWeapon?.secondaryType || "Any type · any hero"}</div>
                  <div className="font-mono-g text-[8px] text-slate-600 mt-1">Type is item metadata; eligibility is based on valid slot and item data.</div>

                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between mb-2">
            <div className="font-mono-g text-[10px] text-slate-400 uppercase tracking-wider">Community Vault</div>
            <label className="font-mono-g text-[9px] text-slate-400 flex items-center gap-1.5">FILTER
              <select aria-label="Filter inventory by equipment slot" value={slotFilter} onChange={(event) => setSlotFilter(event.target.value)}
                className="min-h-9 rounded border border-white/15 bg-slate-950 px-2 text-slate-200">
                <option value="all">All slots ({vault.length})</option>
                {EQUIPMENT_SLOTS.map((slot) => <option key={slot} value={slot}>{EQUIPMENT_SLOT_LABELS[slot]} ({vault.filter((item) => item.slot === slot).length})</option>)}
              </select>
            </label>
          </div>

          {slotItems.length === 0 ? (
            <div className="glass-card rounded-xl p-5 text-center font-mono-g text-xs text-slate-600">
              {vault.length ? "No items match this slot filter." : "No gear waiting in the Vault. Clear waves to bring equipment home."}
            </div>
          ) : (
            <div className="grid gap-2">
              {slotItems.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  equipped={comparisonItemForHero(item)}
                  action={hero ? () => equip(item) : null}
                  actionDisabled={!!hero && !secondaryTypeMatchesHero(hero, item)}
                  actionHint={hero && !secondaryTypeMatchesHero(hero, item) ? "This secondary weapon is incompatible with this hero." : "Recruit or select a hero to equip this item."}
                  actionLabel={hero ? `EQUIP TO ${heroName.toUpperCase()}` : "NO HERO AVAILABLE"}
                  secondaryAction={() => sell(item)}
                  secondaryLabel={`SELL ${item.sellValue}g`}
                  temperAction={() => temper(item)}
                  gold={state.gold}
                  metal={state.metal}
                />
              ))}
              {slotItems.map((item) => (
                <div key={`destroy-${item.id}`} className="flex justify-end -mt-1">
                  <button onClick={() => destroy(item)} className="font-mono-g text-[8px] text-rose-500 flex items-center gap-1"><Trash2 size={9} /> DESTROY {item.name}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto thin-scroll p-3">
          <div className="glass-card rounded-xl p-3 mb-3 border border-yellow-400/20">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-display font-bold text-yellow-300">Kingdom Shoppe</div>
                <div className="font-mono-g text-[9px] text-slate-500">Random stock rotation · every 2 hours</div>
              </div>
              <div className="font-mono-g text-[10px] text-cyan-300">{formatTime(remaining)}</div>
            </div>
          </div>

          {shopItems.length === 0 ? (
            <div className="glass-card rounded-xl p-5 text-center font-mono-g text-xs text-slate-600">The shelves are empty until the next rotation.</div>
          ) : (
            <div className="grid gap-2">
              {shopItems.map((item, index) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  equipped={comparisonItemForHero(item)}
                  action={() => buy(index, item)}
                  actionLabel={`BUY ${item.buyPrice}g`}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
