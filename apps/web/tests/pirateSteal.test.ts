import { describe, expect, it } from "vitest";
import { createGameConfig } from "@hexagonia/shared";
import {
  getAllowedPirateStealTypes,
  resolveEffectivePirateStealType,
  resolveInitialPirateStealType,
  resolvePirateStealTypeOnVictimChange
} from "../src/game-ui/hud/pirateStealHelpers";
import { createTestPlayer, createTestSnapshot } from "./fixtures";

describe("pirateStealHelpers", () => {
  const clothSnapshot = createTestSnapshot({
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.cloth_for_catan"
    }),
    players: [
      createTestPlayer("u1", { username: "Ada", seatIndex: 0, resourceCount: 4, clothCount: 1 }),
      createTestPlayer("u2", { username: "Bjorn", seatIndex: 1, resourceCount: 3, clothCount: 2 }),
      createTestPlayer("u3", { username: "Cleo", seatIndex: 2, resourceCount: 0, clothCount: 2 }),
      createTestPlayer("u4", { username: "Dario", seatIndex: 3, resourceCount: 2, clothCount: 0 })
    ]
  });

  it("computes allowed pirate steal types per victim in Cloth for Catan across >=2 opponents", () => {
    expect(getAllowedPirateStealTypes(clothSnapshot, "u2")).toEqual(["resource", "cloth"]);
    expect(getAllowedPirateStealTypes(clothSnapshot, "u3")).toEqual(["cloth"]);
    expect(getAllowedPirateStealTypes(clothSnapshot, "u4")).toEqual(["resource"]);
    expect(getAllowedPirateStealTypes(clothSnapshot, "missing")).toEqual([]);
  });

  it("never exposes cloth stealing outside seafarers.cloth_for_catan", () => {
    const standardSeafarers = createTestSnapshot({
      gameConfig: createGameConfig({
        rulesFamily: "seafarers",
        scenarioId: "seafarers.fog_islands"
      }),
      players: [
        createTestPlayer("u1", { seatIndex: 0 }),
        createTestPlayer("u2", { seatIndex: 1, resourceCount: 2, clothCount: 4 }),
        createTestPlayer("u3", { seatIndex: 2, resourceCount: 0, clothCount: 3 })
      ]
    });

    expect(getAllowedPirateStealTypes(standardSeafarers, "u2")).toEqual(["resource"]);
    expect(getAllowedPirateStealTypes(standardSeafarers, "u3")).toEqual([]);
  });

  it("selects valid initial steal type and auto-adjusts when switching between opponents", () => {
    const promptClothOnlyFirst = {
      occupant: "pirate" as const,
      tileId: "t-sea-1",
      targetPlayerIds: ["u3", "u4", "u2"],
      pirateStealTypes: ["resource", "cloth"] as ("resource" | "cloth")[]
    };

    // First victim u3 only has cloth -> initial selection must automatically be "cloth"
    expect(resolveInitialPirateStealType(clothSnapshot, promptClothOnlyFirst, "u3")).toBe("cloth");

    // Switching from cloth-only u3 to resource-only u4 must flip selection to "resource"
    expect(resolvePirateStealTypeOnVictimChange(clothSnapshot, "u4", "cloth")).toBe("resource");

    // Switching from resource-only u4 to u2 (has both) keeps "resource"
    expect(resolvePirateStealTypeOnVictimChange(clothSnapshot, "u2", "resource")).toBe("resource");

    // Switching from u2 ("resource") to cloth-only u3 flips to "cloth"
    expect(resolvePirateStealTypeOnVictimChange(clothSnapshot, "u3", "resource")).toBe("cloth");

    // Effective resolution guarantees a stale selectedStealType can never be sent for an invalid victim
    expect(resolveEffectivePirateStealType(clothSnapshot, "pirate", "u4", "cloth")).toEqual({
      derivedTypes: ["resource"],
      effectiveStealType: "resource"
    });
    expect(resolveEffectivePirateStealType(clothSnapshot, "robber", "u2", "cloth")).toEqual({
      derivedTypes: [],
      effectiveStealType: undefined
    });
  });
});
