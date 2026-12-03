import type { Resource, ResourceMap } from "./game.js";
import { RESOURCES } from "./game.js";

export function isValidResourceAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Number.isFinite(value) && value >= 0;
}

export function isValidResourceMap(value: unknown): value is ResourceMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(RESOURCES as readonly string[]).includes(key)) {
      return false;
    }
  }
  return RESOURCES.every((resource) => isValidResourceAmount(record[resource]));
}

export function isValidPartialResourceMap(value: unknown): value is Partial<ResourceMap> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  for (const [key, amount] of Object.entries(record)) {
    if (!(RESOURCES as readonly string[]).includes(key)) {
      return false;
    }
    if (amount !== undefined && !isValidResourceAmount(amount)) {
      return false;
    }
  }
  return true;
}

export function createEmptyResourceMap(): ResourceMap {
  return {
    brick: 0,
    lumber: 0,
    ore: 0,
    grain: 0,
    wool: 0
  };
}

export function cloneResourceMap(input: Partial<ResourceMap> = {}): ResourceMap {
  const next = createEmptyResourceMap();
  for (const resource of RESOURCES) {
    const amount = input[resource] ?? 0;
    if (!isValidResourceAmount(amount)) {
      throw new RangeError(`Invalid resource amount for ${resource}: ${String(amount)}`);
    }
    next[resource] = amount;
  }
  return next;
}

export function addResources(
  current: ResourceMap,
  delta: Partial<ResourceMap>
): ResourceMap {
  const next = cloneResourceMap(current);
  for (const resource of RESOURCES) {
    const amount = delta[resource] ?? 0;
    if (!isValidResourceAmount(amount)) {
      throw new RangeError(`Invalid resource delta for ${resource}: ${String(amount)}`);
    }
    next[resource] += amount;
  }
  return next;
}

export function subtractResources(
  current: ResourceMap,
  delta: Partial<ResourceMap>
): ResourceMap {
  const next = cloneResourceMap(current);
  for (const resource of RESOURCES) {
    const amount = delta[resource] ?? 0;
    if (!isValidResourceAmount(amount)) {
      throw new RangeError(`Invalid resource delta for ${resource}: ${String(amount)}`);
    }
    if (next[resource] < amount) {
      throw new RangeError(`Insufficient ${resource}: have ${next[resource]}, need ${amount}`);
    }
    next[resource] -= amount;
  }
  return next;
}

export function hasResources(
  current: ResourceMap,
  cost: Partial<ResourceMap>
): boolean {
  return RESOURCES.every((resource) => {
    const available = current[resource];
    const required = cost[resource] ?? 0;
    return isValidResourceAmount(available) && isValidResourceAmount(required) && available >= required;
  });
}

export function totalResources(resourceMap: ResourceMap): number {
  return RESOURCES.reduce((total, resource) => total + resourceMap[resource], 0);
}

export function isEmptyResourceMap(resourceMap: Partial<ResourceMap>): boolean {
  return RESOURCES.every((resource) => (resourceMap[resource] ?? 0) === 0);
}

export function equalResourceMaps(a: Partial<ResourceMap>, b: Partial<ResourceMap>): boolean {
  return RESOURCES.every((resource) => (a[resource] ?? 0) === (b[resource] ?? 0));
}

export function toResourceEntries(
  resourceMap: Partial<ResourceMap>
): Array<[Resource, number]> {
  return RESOURCES.map((resource) => [resource, resourceMap[resource] ?? 0]);
}
