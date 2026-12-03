import { useCallback, useEffect } from "react";
import {
  PIRATE_FRAME_TILE_ID,
  RESOURCES,
  type ErrorDescriptor,
  type Locale,
  type MatchEvent,
  type Resource,
  type ResourceMap,
  type ScenarioId
} from "@hexagonia/shared";
import { setLocale as setSessionLocale } from "../state/sessionStore";
import { settingsStore } from "../state/settingsStore";
import { useStore } from "../state/store";
import deLocale from "./locales/de.json";
import enLocale from "./locales/en.json";

export type SupportedLocale = "de" | "en";
export type I18nParams = Record<string, string | number | boolean>;

type LocaleEntry = string | readonly string[] | { readonly [key: string]: LocaleEntry };
type LocaleDictionary = { readonly [key: string]: LocaleEntry };

const DICTIONARIES: Record<SupportedLocale, LocaleDictionary> = {
  de: deLocale as unknown as LocaleDictionary,
  en: enLocale as unknown as LocaleDictionary
};

const SCENARIO_CAMEL_TO_SNAKE: Readonly<Record<string, string>> = {
  headingForNewShores: "heading_for_new_shores",
  fourIslands: "four_islands",
  sixIslands: "six_islands",
  fogIslands: "fog_islands",
  throughTheDesert: "through_the_desert",
  forgottenTribe: "forgotten_tribe",
  clothForCatan: "cloth_for_catan",
  pirateIslands: "pirate_islands",
  wondersOfCatan: "wonders_of_catan",
  newWorld: "new_world"
};

export function resolveSupportedLocale(locale: Locale | null | undefined): SupportedLocale {
  if (typeof locale === "string" && locale.toLowerCase().startsWith("en")) {
    return "en";
  }
  return "de";
}

function normalizeLookupKey(key: string): string {
  if (!key.startsWith("scenario.")) {
    return key;
  }
  const parts = key.split(".");
  if (parts.length >= 4 && parts[1] === "seafarers") {
    const rawName = parts[2] ?? "";
    const mapped = SCENARIO_CAMEL_TO_SNAKE[rawName] ?? rawName;
    return ["scenarios", "seafarers", mapped, ...parts.slice(3)].join(".");
  }
  return `scenarios.${key.slice("scenario.".length)}`;
}

function lookupRawValue(dict: LocaleDictionary, key: string): LocaleEntry | undefined {
  const normalized = normalizeLookupKey(key);
  const segments = normalized.split(".");
  let current: LocaleEntry | undefined = dict;
  for (const segment of segments) {
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return undefined;
    }
    current = (current as LocaleDictionary)[segment];
  }
  return current;
}

function interpolate(template: string, params?: I18nParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (fullMatch, token: string) => {
    const replacement = params[token];
    return replacement === undefined ? fullMatch : String(replacement);
  });
}

export function translate(locale: Locale, key: string, params?: I18nParams): string {
  const lang = resolveSupportedLocale(locale);
  const primary = lookupRawValue(DICTIONARIES[lang], key);
  if (typeof primary === "string") {
    return interpolate(primary, params);
  }
  const fallback = lookupRawValue(DICTIONARIES.en, key);
  if (typeof fallback === "string") {
    return interpolate(fallback, params);
  }
  return key;
}

function isStringArray(value: LocaleEntry | undefined): value is readonly string[] {
  return Array.isArray(value);
}

export function getScenarioHighlights(locale: Locale, scenarioId: ScenarioId): readonly string[] {
  const lang = resolveSupportedLocale(locale);
  const key = `scenarios.${scenarioId}.highlights`;
  const primary = lookupRawValue(DICTIONARIES[lang], key);
  if (isStringArray(primary)) {
    return primary;
  }
  const fallback = lookupRawValue(DICTIONARIES.en, key);
  if (isStringArray(fallback)) {
    return fallback;
  }
  return [];
}

export function formatErrorForLocale(
  locale: Locale,
  descriptor: ErrorDescriptor | null | undefined
): string {
  if (!descriptor) {
    return "";
  }
  const lang = resolveSupportedLocale(locale);
  const params = descriptor.errorParams;

  if (
    descriptor.errorCode === "match.terminated.player_evicted" &&
    typeof params?.username === "string" &&
    params.username.length > 0
  ) {
    return translate(lang, "errors.match.terminated.player_evicted_named", params);
  }

  if (
    descriptor.errorCode === "generic.unknown" &&
    typeof params?.message === "string" &&
    params.message.trim().length > 0
  ) {
    return params.message.trim();
  }

  const errorKey = `errors.${descriptor.errorCode}`;
  const primary = lookupRawValue(DICTIONARIES[lang], errorKey);
  if (typeof primary === "string") {
    return interpolate(primary, params);
  }
  const fallback = lookupRawValue(DICTIONARIES.en, errorKey);
  if (typeof fallback === "string") {
    return interpolate(fallback, params);
  }
  return translate(lang, "errors.generic.unknown");
}

function resolvePlayerName(
  locale: SupportedLocale,
  playerId: string | null | undefined,
  playerNameById: Record<string, string>
): string {
  if (playerId) {
    const found = playerNameById[playerId];
    if (found) {
      return found;
    }
  }
  return translate(locale, "common.unknownPlayer");
}

function formatResourceMap(locale: SupportedLocale, map: ResourceMap): string {
  const parts: string[] = [];
  for (const resource of RESOURCES) {
    const count = map[resource];
    if (count > 0) {
      parts.push(`${count} ${translate(locale, `resources.${resource}`)}`);
    }
  }
  return parts.join(", ");
}

function formatResourceList(locale: SupportedLocale, resources: readonly Resource[]): string {
  const counts: ResourceMap = {
    brick: 0,
    lumber: 0,
    ore: 0,
    grain: 0,
    wool: 0
  };
  for (const resource of resources) {
    counts[resource] += 1;
  }
  return formatResourceMap(locale, counts);
}

function assertNever(value: never): string {
  void value;
  return "";
}

export function formatEventForLocale(
  locale: Locale,
  event: MatchEvent,
  playerNameById: Record<string, string>
): string {
  const lang = resolveSupportedLocale(locale);
  const actor = resolvePlayerName(lang, event.byPlayerId, playerNameById);

  switch (event.type) {
    case "starting_player_rolled":
      return translate(lang, "events.starting_player_rolled", {
        player: resolvePlayerName(lang, event.payload.winnerPlayerId, playerNameById)
      });

    case "match_started":
      return translate(lang, "events.match_started", {
        player: resolvePlayerName(lang, event.payload.startingPlayerId, playerNameById)
      });

    case "beginner_setup_applied":
      return translate(lang, "events.beginner_setup_applied");

    case "initial_settlement_placed":
      return translate(lang, "events.initial_settlement_placed", { player: actor });

    case "initial_road_placed":
      return translate(
        lang,
        event.payload.routeType === "ship"
          ? "events.initial_road_placed_ship"
          : "events.initial_road_placed_road",
        { player: actor }
      );

    case "initial_resources_granted":
      return translate(lang, "events.initial_resources_granted", {
        player: actor,
        resources: formatResourceMap(lang, event.payload.resources) || translate(lang, "common.none")
      });

    case "resources_discarded":
      return translate(lang, "events.resources_discarded", {
        player: actor,
        count: event.payload.count
      });

    case "dice_rolled":
      return translate(lang, "events.dice_rolled", {
        player: actor,
        d1: event.payload.dice[0],
        d2: event.payload.dice[1],
        total: event.payload.total
      });

    case "resources_distributed": {
      const summaries: string[] = [];
      for (const [playerId, grant] of Object.entries(event.payload.grantsByPlayerId)) {
        const formatted = formatResourceMap(lang, grant);
        if (formatted) {
          summaries.push(`${resolvePlayerName(lang, playerId, playerNameById)}: ${formatted}`);
        }
      }
      if (summaries.length > 0) {
        return translate(lang, "events.resources_distributed", {
          roll: event.payload.roll,
          summary: summaries.join(" · ")
        });
      }
      if (event.payload.blockedResources.length > 0) {
        const blocked = event.payload.blockedResources
          .map((res) => translate(lang, `resources.${res}`))
          .join(", ");
        return translate(lang, "events.resources_distributed_blocked", {
          roll: event.payload.roll,
          blocked
        });
      }
      return translate(lang, "events.resources_distributed_none", {
        roll: event.payload.roll
      });
    }

    case "road_built":
      return translate(lang, event.payload.freeBuild ? "events.road_built_free" : "events.road_built", {
        player: actor
      });

    case "ship_built":
      if (event.payload.routeType === "warship") {
        return translate(lang, "events.ship_built_warship", { player: actor });
      }
      return translate(lang, event.payload.freeBuild ? "events.ship_built_free" : "events.ship_built", {
        player: actor
      });

    case "ship_moved":
      return translate(lang, "events.ship_moved", { player: actor });

    case "settlement_built":
      return translate(lang, "events.settlement_built", { player: actor });

    case "city_built":
      return translate(lang, "events.city_built", { player: actor });

    case "development_card_bought":
      return translate(lang, "events.development_card_bought", {
        player: actor,
        remaining: event.payload.remaining
      });

    case "development_card_played": {
      const payload = event.payload;
      switch (payload.cardType) {
        case "knight":
          return translate(lang, "events.development_card_played_knight", { player: actor });
        case "road_building":
          return translate(lang, "events.development_card_played_road_building", { player: actor });
        case "year_of_plenty":
          return translate(lang, "events.development_card_played_year_of_plenty", {
            player: actor,
            r1: translate(lang, `resources.${payload.resources[0]}`),
            r2: translate(lang, `resources.${payload.resources[1]}`)
          });
        case "monopoly":
          return translate(lang, "events.development_card_played_monopoly", {
            player: actor,
            resource: translate(lang, `resources.${payload.resource}`),
            total: payload.total
          });
      }
    }

    case "robber_moved":
      if (event.payload.targetPlayerId) {
        return translate(lang, "events.robber_moved_stole", {
          player: actor,
          target: resolvePlayerName(lang, event.payload.targetPlayerId, playerNameById)
        });
      }
      return translate(lang, "events.robber_moved", { player: actor });

    case "pirate_moved":
      if (event.payload.tileId === PIRATE_FRAME_TILE_ID) {
        return translate(lang, "events.pirate_moved_frame", { player: actor });
      }
      if (event.payload.targetPlayerId) {
        const target = resolvePlayerName(lang, event.payload.targetPlayerId, playerNameById);
        return translate(
          lang,
          event.payload.stealType === "cloth"
            ? "events.pirate_moved_stole_cloth"
            : "events.pirate_moved_stole_resource",
          { player: actor, target }
        );
      }
      return translate(lang, "events.pirate_moved", { player: actor });

    case "pirate_fleet_moved":
      return translate(lang, "events.pirate_fleet_moved", {
        distance: event.payload.distance,
        strength: event.payload.strength
      });

    case "pirate_fleet_attacked": {
      const target = resolvePlayerName(lang, event.payload.targetPlayerId, playerNameById);
      if (event.payload.outcome === "won") {
        return translate(lang, "events.pirate_fleet_attacked_won", {
          player: target,
          playerStrength: event.payload.playerStrength,
          pirateStrength: event.payload.pirateStrength
        });
      }
      if (event.payload.outcome === "lost") {
        return translate(lang, "events.pirate_fleet_attacked_lost", {
          player: target,
          playerStrength: event.payload.playerStrength,
          pirateStrength: event.payload.pirateStrength,
          discardCount: event.payload.discardCount ?? 0
        });
      }
      return translate(lang, "events.pirate_fleet_attacked_tied", {
        player: target,
        playerStrength: event.payload.playerStrength,
        pirateStrength: event.payload.pirateStrength
      });
    }

    case "pirate_seven_stolen":
      return translate(lang, "events.pirate_seven_stolen", {
        player: actor,
        target: resolvePlayerName(lang, event.payload.targetPlayerId, playerNameById)
      });

    case "warship_converted":
      return translate(lang, "events.warship_converted", { player: actor });

    case "fog_tile_revealed": {
      const { terrain, token } = event.payload;
      if (terrain === "sea") {
        return translate(lang, "events.fog_tile_revealed_sea", { player: actor });
      }
      if (terrain === "gold" && token !== null) {
        return translate(lang, "events.fog_tile_revealed_gold", { player: actor, token });
      }
      const terrainLabel = translate(lang, `resources.${terrain}`);
      if (token !== null) {
        return translate(lang, "events.fog_tile_revealed_land", {
          player: actor,
          terrain: terrainLabel,
          token
        });
      }
      return translate(lang, "events.fog_tile_revealed_land_no_token", {
        player: actor,
        terrain: terrainLabel
      });
    }

    case "gold_resource_chosen":
      return translate(lang, "events.gold_resource_chosen", {
        player: actor,
        resources: formatResourceList(lang, event.payload.resources)
      });

    case "scenario_setup_completed":
      return translate(lang, "events.scenario_setup_completed");

    case "harbor_token_placed":
      return translate(lang, "events.harbor_token_placed", {
        player: actor,
        port: translate(lang, `ports.${event.payload.portType}`)
      });

    case "scenario_reward_claimed":
      return translate(lang, `events.scenario_reward_claimed_${event.payload.rewardType}`, {
        player: actor
      });

    case "wonder_claimed":
      return translate(lang, "events.wonder_claimed", {
        player: actor,
        wonder: event.payload.wonderId
          ? translate(lang, `wonders.${event.payload.wonderId}.name`)
          : translate(lang, "prompts.wonder.title")
      });

    case "wonder_level_built":
      return translate(lang, "events.wonder_level_built", {
        player: actor,
        level: event.payload.level,
        wonder: event.payload.wonderId
          ? translate(lang, `wonders.${event.payload.wonderId}.name`)
          : translate(lang, "prompts.wonder.title")
      });

    case "fortress_attacked":
      return translate(
        lang,
        event.payload.defeated ? "events.fortress_attacked_won" : "events.fortress_attacked_lost",
        {
          player: actor,
          strength: event.payload.strength
        }
      );

    case "trade_offered":
      if (event.payload.toPlayerId) {
        return translate(lang, "events.trade_offered_target", {
          player: actor,
          target: resolvePlayerName(lang, event.payload.toPlayerId, playerNameById)
        });
      }
      return translate(lang, "events.trade_offered", { player: actor });

    case "trade_completed":
      return translate(lang, "events.trade_completed", {
        player: actor,
        from: resolvePlayerName(lang, event.payload.fromPlayerId, playerNameById)
      });

    case "trade_declined":
      return translate(lang, "events.trade_declined", { player: actor });

    case "trade_cancelled":
      return translate(lang, "events.trade_cancelled", { player: actor });

    case "maritime_trade":
      return translate(lang, "events.maritime_trade", {
        player: actor,
        giveCount: event.payload.giveCount,
        give: translate(lang, `resources.${event.payload.give}`),
        receive: formatResourceMap(lang, event.payload.receive)
      });

    case "special_build_started":
      return translate(lang, "events.special_build_started", {
        player: resolvePlayerName(lang, event.payload.builderPlayerId, playerNameById)
      });

    case "paired_player_started":
      return translate(lang, "events.paired_player_started", {
        player: resolvePlayerName(lang, event.payload.secondaryPlayerId, playerNameById)
      });

    case "turn_ended":
      return translate(lang, "events.turn_ended", {
        turn: event.payload.turn,
        player: resolvePlayerName(lang, event.payload.nextPlayerId, playerNameById)
      });

    case "longest_road_awarded":
      return translate(lang, "events.longest_road_awarded", {
        player: actor,
        length: event.payload.length
      });

    case "longest_road_lost":
      return translate(lang, "events.longest_road_lost", { player: actor });

    case "largest_army_awarded":
      return translate(lang, "events.largest_army_awarded", {
        player: actor,
        knights: event.payload.knightCount
      });

    case "largest_army_lost":
      return translate(lang, "events.largest_army_lost", { player: actor });

    case "game_won":
      return translate(lang, "events.game_won", {
        player: actor,
        victoryPoints: event.payload.victoryPoints
      });

    default:
      return assertNever(event);
  }
}

export interface UseI18nResult {
  readonly locale: SupportedLocale;
  readonly setLocale: (locale: SupportedLocale) => void;
  readonly t: (key: string, params?: I18nParams) => string;
  readonly formatError: (descriptor: ErrorDescriptor | null | undefined) => string;
  readonly formatEvent: (event: MatchEvent, playerNameById: Record<string, string>) => string;
  readonly getHighlights: (scenarioId: ScenarioId) => readonly string[];
}

export function useI18n(): UseI18nResult {
  const rawLocale = useStore(settingsStore, (state) => state.locale);
  const locale = resolveSupportedLocale(rawLocale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = useCallback((nextLocale: SupportedLocale) => {
    void setSessionLocale(nextLocale);
  }, []);

  const t = useCallback(
    (key: string, params?: I18nParams) => translate(locale, key, params),
    [locale]
  );

  const formatError = useCallback(
    (descriptor: ErrorDescriptor | null | undefined) => formatErrorForLocale(locale, descriptor),
    [locale]
  );

  const formatEvent = useCallback(
    (event: MatchEvent, playerNameById: Record<string, string>) =>
      formatEventForLocale(locale, event, playerNameById),
    [locale]
  );

  const getHighlights = useCallback(
    (scenarioId: ScenarioId) => getScenarioHighlights(locale, scenarioId),
    [locale]
  );

  return {
    locale,
    setLocale,
    t,
    formatError,
    formatEvent,
    getHighlights
  };
}
