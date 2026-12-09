import React, { act } from "react";
import { createRoot } from "react-dom/client";
import Armory from "./Armory";
import { createHeroModel } from "../game/heroModel";
import { createEquipmentItem } from "../game/equipment";
import { createNewState } from "../game/logic";

let mockGameContext;
jest.mock("@/context/GameProvider", () => ({ useGame: () => mockGameContext }), { virtual: true });
jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("@/components/ui-kit", () => ({
  NeonButton: ({ children, ...props }) => <button {...props}>{children}</button>,
  SectionTitle: ({ children }) => <div>{children}</div>,
  TopResourceHUD: () => null,
}), { virtual: true });
jest.mock("@/game/config", () => jest.requireActual("../game/config"), { virtual: true });
jest.mock("@/game/equipment", () => jest.requireActual("../game/equipment"), { virtual: true });
jest.mock("@/game/logic", () => jest.requireActual("../game/logic"), { virtual: true });
jest.mock("@/game/classlessCombatEffects", () => jest.requireActual("../game/classlessCombatEffects"), { virtual: true });
jest.mock("@/game/libraryResearch", () => jest.requireActual("../game/libraryResearch"), { virtual: true });

describe("Armory equipment flow", () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const state = createNewState();
    state.heroes = [createHeroModel({ id: "armory-active", name: "Aster Vale" })];
    state.bench = [createHeroModel({ id: "armory-reserve", name: "Bryn Ashvale" })];
    state.vault = [{ ...createEquipmentItem(1, "PrimaryWeapon", () => 0, "test"), id: "armory-weapon" }];
    mockGameContext = {
      state,
      mutate: jest.fn((change) => change(state)),
      setScreen: jest.fn(),
      saveNow: jest.fn(),
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.clearAllMocks();
  });

  test("selects a named bench hero and equips the Vault item directly to them", () => {
    act(() => root.render(<Armory />));
    act(() => container.querySelector('[data-testid="armory-target-armory-reserve"]').click());

    expect(container.textContent).toContain("EQUIPPED · Bryn Ashvale · BENCH");
    const equipButton = [...container.querySelectorAll("button")]
      .find((button) => button.textContent.includes("EQUIP TO BRYN ASHVALE"));
    expect(equipButton).toBeTruthy();
    act(() => equipButton.click());

    expect(mockGameContext.state.bench[0].equipment.PrimaryWeapon.id).toBe("armory-weapon");
    expect(mockGameContext.state.vault).toHaveLength(0);
  });
});
