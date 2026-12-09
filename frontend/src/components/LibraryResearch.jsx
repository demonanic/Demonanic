import { useState } from "react";
import { toast } from "sonner";
import { Brain, FlaskConical, BookOpen, Sparkles, Clock3 } from "lucide-react";
import { NeonButton, StatBar } from "@/components/ui-kit";
import { SPELL_ELEMENTS, SPELL_EFFECTS, LIBRARY_RULES, librarySuccessChance, createSpellBlueprint, startSpellResearch, mageAffinities, mageIntelligence, spellHeroId, spellIntelligenceRequirement, mageCanUseSpell, mageSpellbookCapacity, customSpellIntelligenceRequirement, randomDiscoveryPool, randomDiscoveryAlternatives } from "@/game/libraryResearch";

export default function LibraryResearch({ state, mutate }) {
  const [mode, setMode] = useState("custom");
  const [element, setElement] = useState("fire");
  const [effect, setEffect] = useState("intensity");
  const [hours, setHours] = useState(6);
  const order = state.libraryResearch;
  const heroes = [...(state.heroes || []), ...(state.bench || [])]
    .filter((item) => spellHeroId(item) && spellHeroId(item) !== order?.mageId && !(state.academyHeroes || []).some((busy) => spellHeroId(busy) === spellHeroId(item)));
  const [heroId, setHeroId] = useState(spellHeroId(heroes[0]) || "");
  const hero = heroes.find((item) => spellHeroId(item) === heroId) || heroes[0] || null;
  const affinities = mageAffinities(hero);
  const intelligence = hero ? mageIntelligence(hero) : 0;
  const library = state.buildings?.library || { level: 1, hp: 1000, maxHp: 1000, unlocked: true };
  const blueprints = state.libraryBlueprints || [];
  const spells = state.librarySpells || [];
  const occupiedSlots = hero ? (hero.spellbook || []).length + blueprints.filter((blueprint) => blueprint.mageId === spellHeroId(hero)).length : 0;
  const spellCapacity = mageSpellbookCapacity(hero);
  const randomPoolSize = hero ? randomDiscoveryPool(state, hero).length : 0;
  const randomAlternatives = hero ? randomDiscoveryAlternatives(state, hero) : { eligible: [], intelligenceLocked: [], affinityLocked: [] };
  const chance = hero ? librarySuccessChance(state, intelligence) : null;
  const ready = library.unlocked !== false && Number(library.hp) > 0;
  const researchProgress = order ? Math.max(0, Math.min(1, 1 - order.remainingSeconds / Math.max(1, order.durationSeconds))) : 0;

  const discover = () => mutate((s) => {
    const result = createSpellBlueprint(s, { mageId: spellHeroId(hero), mode, element, effect });
    if (!result.ok) {
      const message = result.reason === "resources" ? "Need 80 Gold and 20 Stone to attempt discovery." :
        result.reason === "catalog" || result.reason === "incompatible" ? mode === "random"
          ? "This hero has no undiscovered random spells matching their current affinity and Intelligence. Choose another hero, improve Intelligence, or unlock a secondary affinity at level 10."
          : "No undiscovered spell matches this hero's affinity, Intelligence, and selected design. Try another compatible element/effect or improve Intelligence." :
        result.reason === "hero" ? "Choose an available hero before discovery." :
        result.reason === "capacity" ? "This hero has reached their spellbook limit. Level up to unlock more capacity." :
        result.reason === "intelligence" ? `Custom designs require Intelligence ${result.requiredIntelligence}. Train this hero first.` :
        result.reason === "library" ? "The Library must be repaired and unlocked." :
        `Design failed (${Math.round(result.chance)}% chance). Try higher Intelligence or Library level.`;
      toast.error(message);
    } else {
      toast.success(`Blueprint discovered: ${result.blueprint.name}`);
    }
  });

  const research = (blueprint) => mutate((s) => {
    const result = startSpellResearch(s, blueprint.id, hours);
    if (!result.ok) {
      toast.error(result.reason === "resources" ? `Research needs ${Math.ceil(hours * LIBRARY_RULES.researchGoldPerHour)} Gold and ${Math.ceil(hours * LIBRARY_RULES.researchStonePerHour)} Stone.` : "Finish the current research first.");
    } else toast.success(`Research started for ${result.mageName} · ${result.durationHours} hours`);
  });

  return (
    <div className="mt-3 rounded-xl border border-fuchsia-400/25 bg-fuchsia-400/5 p-3" data-testid="library-spell-research">
      <div className="flex items-center justify-between gap-2">
        <div><div className="font-display font-bold text-lg text-fuchsia-100"><BookOpen size={16} className="inline mr-1" /> SPELL RESEARCH</div>
          <p className="font-mono-g text-[10px] text-slate-400">Discover blueprints, then choose research time to set the spell's strength.</p></div>
        <div className="text-right"><div className="font-mono-g text-[9px] text-slate-400">SUCCESS CHANCE</div><div className="font-display font-bold text-xl text-fuchsia-200">{chance == null ? "—" : `${Math.round(chance)}%`}</div></div>
      </div>
      {!ready && <p className="mt-2 text-xs text-rose-300">Repair and unlock the Library to continue.</p>}
      {heroes.length === 0 ? <p className="mt-3 rounded border border-rose-400/30 p-2 text-xs text-rose-200">{order ? "Your assigned hero is busy researching. Another hero can begin when research finishes." : "No available hero can be assigned. Heroes in the Academy or Library are busy until recalled or research completes."}</p> : (
        <div className="mt-3 rounded border border-fuchsia-400/20 bg-black/25 p-2">
          <label className="font-mono-g text-[10px] text-fuchsia-100">SPELL CREATOR
            <select aria-label="Spell creator" value={spellHeroId(hero) || ""} onChange={(e) => { const next = heroes.find((item) => spellHeroId(item) === e.target.value); setHeroId(e.target.value); if (next && !mageAffinities(next).includes(element)) setElement(next.primaryAffinity); }} className="block w-full mt-1 rounded bg-black/50 border border-fuchsia-400/30 p-2 text-xs text-white">
              {heroes.map((item) => { const id = spellHeroId(item); return <option key={id} value={id}>{item.identity?.name || item.name || "Hero"} · L{item.progression?.level || item.level || 1}{state.bench?.some((reserve) => spellHeroId(reserve) === id) ? " · RESERVE" : " · SQUAD"}</option>; })}
            </select>
          </label>
          {hero && <div className="mt-2 font-mono-g text-[10px] text-slate-300">
            <div>PRIMARY AFFINITY: <span className="text-fuchsia-200">{hero.primaryAffinity?.toUpperCase() || "UNSET"}</span>{hero.secondaryAffinity ? " · SECONDARY: " + hero.secondaryAffinity.toUpperCase() : ""}</div>
            <div>INTELLIGENCE {intelligence} · SPELL SUCCESS {chance == null ? "—" : `${Math.round(chance)}%`}</div><div>PERSONAL SPELLBOOK: {occupiedSlots}/{spellCapacity} slots</div>
            <div className="text-slate-500">The selected hero occupies the Library during research and cannot join a battle until it finishes.</div>
          </div>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 mt-3">
        <button type="button" aria-pressed={mode === "custom"} onClick={() => setMode("custom")} className={`rounded border p-2 font-mono-g text-xs ${mode === "custom" ? "border-fuchsia-300 bg-fuchsia-300/15 text-fuchsia-100" : "border-white/10 text-slate-400"}`}>CUSTOM DESIGN</button>
        <button type="button" aria-pressed={mode === "random"} onClick={() => setMode("random")} className={`rounded border p-2 font-mono-g text-xs ${mode === "random" ? "border-fuchsia-300 bg-fuchsia-300/15 text-fuchsia-100" : "border-white/10 text-slate-400"}`}>RANDOM DISCOVERY</button>
      </div>
      {mode === "random" && hero && (
        <div className="mt-2 rounded border border-fuchsia-400/15 bg-black/20 p-2 font-mono-g text-[10px] text-slate-300" data-testid="random-discovery-pool">
          {randomPoolSize > 0 ? (
            <p>{randomPoolSize} eligible undiscovered spell{randomPoolSize === 1 ? "" : "s"}.</p>
          ) : (
            <>
              <p className="text-amber-200">No random spells are eligible for this hero right now. No resources will be spent until an eligible spell exists.</p>
              {randomAlternatives.intelligenceLocked.length > 0 && <p className="mt-1">Train Intelligence to unlock: {randomAlternatives.intelligenceLocked.slice(0, 3).map((spell) => `${spell.name} (INT ${spellIntelligenceRequirement(spell)})`).join(", ")}{randomAlternatives.intelligenceLocked.length > 3 ? ", …" : ""}.</p>}
              {randomAlternatives.affinityLocked.length > 0 && <p className="mt-1">Other affinities: {Array.from(new Set(randomAlternatives.affinityLocked.map((spell) => spell.element))).map((item) => item.toUpperCase()).join(", ")}. A secondary affinity can be unlocked at hero level 10.</p>}
              {randomAlternatives.intelligenceLocked.length === 0 && randomAlternatives.affinityLocked.length === 0 && <p className="mt-1">All catalog spells for this hero are already learned or pending research. Finish or review existing blueprints, or develop a secondary affinity when available.</p>}
            </>
          )}
        </div>
      )}
      {mode === "custom" && <div className="grid grid-cols-2 gap-2 mt-2">
        <label className="font-mono-g text-[10px] text-slate-300">ELEMENT<select aria-label="Spell element" value={element} onChange={(e) => setElement(e.target.value)} className="block w-full mt-1 rounded bg-black/50 border border-fuchsia-400/30 p-2 text-xs text-white">{SPELL_ELEMENTS.map((item) => <option key={item} value={item} disabled={!affinities.includes(item)}>{item.toUpperCase()}{affinities.includes(item) ? "" : " · NO AFFINITY"}</option>)}</select></label>
        <label className="font-mono-g text-[10px] text-slate-300">EFFECT<select aria-label="Spell effect" value={effect} onChange={(e) => setEffect(e.target.value)} className="block w-full mt-1 rounded bg-black/50 border border-fuchsia-400/30 p-2 text-xs text-white">{SPELL_EFFECTS.map((item) => <option key={item} value={item}>{item.toUpperCase()}</option>)}</select></label>
      </div>}
      <div className="mt-2 rounded bg-black/25 p-2 font-mono-g text-[10px] text-slate-400">
        <div><Sparkles size={12} className="inline mr-1" />Chance uses the selected hero's Intelligence and Library level.</div>
        <div>Elements: Fire · Ice · Poison · Electric · Mind</div><div>Effects: Area · Time · Intensity</div>
      </div>
      <NeonButton color="magenta" className="w-full mt-2" disabled={!ready || !hero || occupiedSlots >= spellCapacity || (mode === "custom" && (!affinities.includes(element) || intelligence < customSpellIntelligenceRequirement(hero))) || !!order || (state.gold || 0) < LIBRARY_RULES.discoveryGold || (state.stone || 0) < LIBRARY_RULES.discoveryStone} onClick={discover}><FlaskConical size={13} className="inline mr-1" /> {mode === "custom" ? "ROLL FOR CUSTOM BLUEPRINT" : "ROLL FOR RANDOM SPELL" } · 80G / 20S</NeonButton>

      {order && <div className="mt-3 rounded border border-fuchsia-400/30 bg-black/30 p-2" data-testid="library-active-research">
        <div className="font-display font-bold text-sm text-fuchsia-100"><Clock3 size={13} className="inline mr-1" /> RESEARCH IN PROGRESS</div>
        <div className="font-mono-g text-xs mt-1">{blueprints.find((item) => item.id === order.blueprintId)?.name || "Spell blueprint"} · {blueprints.find((item) => item.id === order.blueprintId)?.heroName || blueprints.find((item) => item.id === order.blueprintId)?.mageName || "Assigned hero"}</div>
        <div className="font-mono-g text-[10px] text-slate-400">{Math.ceil(order.remainingSeconds / 3600)}h remaining · selected duration {order.chosenHours}h</div>
        <div className="mt-2"><StatBar frac={researchProgress} color="#D946EF" height={6} /></div>
      </div>}

      {blueprints.length > 0 && <div className="mt-3">
        <div className="font-display font-bold text-sm text-fuchsia-100">BLUEPRINTS ({blueprints.length})</div>
        {blueprints.map((blueprint) => <div key={blueprint.id} className="mt-2 rounded bg-black/25 p-2">
          <div className="font-display font-bold text-sm">{blueprint.name}</div>
          <div className="font-mono-g text-[10px] text-slate-400">{blueprint.element.toUpperCase()} · {blueprint.effect.toUpperCase()} · INT {spellIntelligenceRequirement(blueprint)} · {blueprint.description}</div><div className="font-mono-g text-[9px] text-fuchsia-200/80">Assigned to {blueprint.heroName || blueprint.mageName || "hero"}</div>
              {!order && <><label className="block mt-2 font-mono-g text-[10px] text-fuchsia-100">Research duration: {hours} hour{hours === 1 ? "" : "s"}</label><input aria-label={`Research hours for ${blueprint.name}`} type="range" min={LIBRARY_RULES.minResearchHours} max={LIBRARY_RULES.maxResearchHours} step="1" value={hours} onChange={(e) => setHours(Number(e.target.value))} className="w-full" /><div className="flex justify-between font-mono-g text-[9px] text-slate-500"><span>1h · quicker, weaker</span><span>24h · slower, stronger</span></div><div className="font-mono-g text-[10px] text-slate-400">Cost: {hours * LIBRARY_RULES.researchGoldPerHour} Gold / {hours * LIBRARY_RULES.researchStonePerHour} Stone</div><NeonButton color="magenta" className="w-full mt-2" disabled={!ready || !!order || !heroes.some((item) => spellHeroId(item) === blueprint.mageId && mageCanUseSpell(item, blueprint))} onClick={() => research(blueprint)}>BEGIN RESEARCH</NeonButton></>}
        </div>)}
      </div>}

      <div className="mt-3 border-t border-fuchsia-400/20 pt-3">
        <div className="font-display font-bold text-sm text-fuchsia-100">PERSONAL SPELLBOOKS · LEGACY SPELLS ({spells.length})</div>
        {spells.length === 0 ? <p className="font-mono-g text-[10px] text-slate-500 mt-1">New research is stored in the assigned hero's personal spellbook.</p> : spells.map((spell) => <div key={spell.id} className="mt-2 rounded bg-black/25 p-2"><div className="font-display font-bold text-sm">{spell.name} <span className="text-fuchsia-200">· {spell.strength} power</span></div><div className="font-mono-g text-[10px] text-slate-400">{spell.element.toUpperCase()} · {spell.effect.toUpperCase()} · {spell.researchHours}h research · {spell.manaCost} mana</div><p className="font-mono-g text-[10px] text-slate-400 mt-1">{spell.description}</p></div>)}
      </div>
    </div>
  );
}
