import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createHeroModel } from "../game/heroModel";
import { createNewState } from "../game/logic";
import { gameApi } from "../api";
import Preparation from "./Preparation";

let mockGameContext;

jest.mock("../context/GameProvider", () => ({ useGame: () => mockGameContext }));
jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("../api", () => ({ gameApi: { reward: jest.fn() } }));
jest.mock("../components/ui-kit", () => ({
  NeonButton: ({ children, ...props }) => <button {...props}>{children}</button>,
  TopResourceHUD: () => null,
  SectionTitle: ({ children }) => <div>{children}</div>,
  StatBar: () => null,
  HeroMiniSprite: () => null,
}));
jest.mock("../components/cards", () => ({ HeroCard: () => null, TowerCard: () => null }));
jest.mock("../components/CastleBuildings", () => () => null);
jest.mock("../components/DebugPanel", () => () => null);
jest.mock("../components/ui/tabs", () => ({
  Tabs: ({ children }) => <div>{children}</div>,
  TabsList: ({ children }) => <div>{children}</div>,
  TabsTrigger: ({ children }) => <button>{children}</button>,
  TabsContent: ({ children }) => <div>{children}</div>,
}));

describe("classless preparation battle entry", () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const state = createNewState();
    state.heroes = [createHeroModel({ id: "prep-gated-hero" })];
    mockGameContext = {
      state,
      mutate: jest.fn((change) => change(state)),
      setScreen: jest.fn(),
      saveNow: jest.fn(),
      offlineGains: {},
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test("saves and enters battle for a classless squad", () => {
    act(() => root.render(<Preparation />));
    expect(container.querySelector('[data-testid="prep-hero-prep-gated-hero"]')).not.toBeNull();
    act(() => container.querySelector('[data-testid="start-wave-button"]').click());

    expect(container.querySelector('[data-testid="classless-combat-notice"]')).toBeNull();
    expect(mockGameContext.saveNow).toHaveBeenCalledTimes(1);
    expect(mockGameContext.setScreen).toHaveBeenCalledWith("battle");
  });

  test("classless defeated heroes keep separate paid and verified-ad revival options", async () => {
    const hero = createHeroModel({ id: "prep-fallen-hero" });
    hero.combat.hp = 0;
    mockGameContext.state.heroes = [hero];
    mockGameContext.state.gold = 500;
    act(() => root.render(<Preparation />));

    await act(async () => {
      gameApi.reward.mockResolvedValueOnce({ data: { granted: true, completed: true, verified: true, mock: false } });
      container.querySelector('[data-testid="hero-slot-0-revive"]').click();
    });
    expect(hero.combat.hp).toBe(150);
    expect(mockGameContext.state.gold).toBe(200);

    hero.combat.hp = 0;
    mockGameContext.state.gold = 500;
    await act(async () => {
      gameApi.reward.mockResolvedValueOnce({ data: { granted: true, completed: true, verified: true, mock: false } });
      container.querySelector('[data-testid="hero-slot-0-ad-revive"]').click();
      await Promise.resolve();
    });
    expect(hero.combat.hp).toBe(225);
    expect(mockGameContext.state.gold).toBe(500);
    expect(gameApi.reward).toHaveBeenCalledWith("revive_hero", "mock_admob", { wave: 1, prep: true });
  });
});
