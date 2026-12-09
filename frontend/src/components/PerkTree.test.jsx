import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createHero } from "../game/logic";
import PerkTree from "./PerkTree";

describe("PerkTree branch presentation", () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test.each([
    ["knight", ["Warden", "Vanguard", "Champion"]],
    ["rouge", ["Saboteur", "Assassin", "Shadow"]],
    ["mage", ["Elementalist", "Occultist", "Arcanist"]],
    ["archer", ["Marksman", "Ranger", "Artillerist"]],
  ])("shows the three named %s specializations", (cls, branches) => {
    act(() => root.render(<PerkTree hero={createHero(cls)} />));

    const labels = [...container.querySelectorAll('[data-testid^="perk-branch-"]')]
      .map((element) => element.textContent.trim());
    expect(labels).toHaveLength(3);
    branches.forEach((branch) => expect(labels.some((label) => label.startsWith(branch))).toBe(true));
  });
});
