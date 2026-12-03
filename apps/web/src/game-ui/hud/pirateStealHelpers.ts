import type { MatchSnapshot, PirateStealType, TileOccupant } from "@hexagonia/shared";
import type { StealTargetPrompt } from "../../state/hudStore";

export function getAllowedPirateStealTypes(
  snapshot: MatchSnapshot | null,
  victimId: string | null
): PirateStealType[] {
  if (!snapshot || !victimId) {
    return [];
  }
  const target = snapshot.players.find((player) => player.id === victimId);
  if (!target) {
    return [];
  }
  const types: PirateStealType[] = [];
  if (target.resourceCount > 0) {
    types.push("resource");
  }
  if (
    snapshot.gameConfig.scenarioId === "seafarers.cloth_for_catan" &&
    (target.clothCount ?? 0) > 0
  ) {
    types.push("cloth");
  }
  return types;
}

export function resolveInitialPirateStealType(
  snapshot: MatchSnapshot | null,
  stealPrompt: StealTargetPrompt | null,
  victimId: string | null
): PirateStealType {
  if (!stealPrompt) {
    return "resource";
  }
  if (stealPrompt.occupant === "pirate" && victimId && snapshot) {
    const allowed = getAllowedPirateStealTypes(snapshot, victimId);
    if (allowed.length > 0) {
      return allowed[0]!;
    }
    return "resource";
  }
  return stealPrompt.pirateStealTypes?.[0] ?? "resource";
}

export function resolvePirateStealTypeOnVictimChange(
  snapshot: MatchSnapshot | null,
  victimId: string,
  currentStealType: PirateStealType
): PirateStealType {
  const allowed = getAllowedPirateStealTypes(snapshot, victimId);
  if (allowed.length === 0) {
    return "resource";
  }
  if (allowed.includes(currentStealType)) {
    return currentStealType;
  }
  return allowed[0]!;
}

export function resolveEffectivePirateStealType(
  snapshot: MatchSnapshot | null,
  occupant: TileOccupant,
  victimId: string | null,
  selectedStealType: PirateStealType
): {
  derivedTypes: PirateStealType[];
  effectiveStealType: PirateStealType | undefined;
} {
  if (occupant !== "pirate") {
    return { derivedTypes: [], effectiveStealType: undefined };
  }
  const derivedTypes = getAllowedPirateStealTypes(snapshot, victimId);
  if (derivedTypes.length === 0) {
    return { derivedTypes, effectiveStealType: undefined };
  }
  const effectiveStealType = derivedTypes.includes(selectedStealType)
    ? selectedStealType
    : derivedTypes[0];
  return { derivedTypes, effectiveStealType };
}
