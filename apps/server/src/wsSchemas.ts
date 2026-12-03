import {
  PIRATE_STEAL_TYPES,
  PORT_TYPES,
  RESOURCES,
  ROUTE_BUILD_TYPES,
  TILE_TERRAINS,
  WONDER_IDS,
  type ActionIntent,
  type ClientMessage
} from "@hexagonia/shared";
import { z } from "zod";

const idSchema = z.string().min(1).max(128);
const resourceSchema = z.enum(RESOURCES);
const portTypeSchema = z.enum(PORT_TYPES);
const tileTerrainSchema = z.enum(TILE_TERRAINS);
const routeBuildTypeSchema = z.enum(ROUTE_BUILD_TYPES);
const pirateStealTypeSchema = z.enum(PIRATE_STEAL_TYPES);
const wonderIdSchema = z.enum(WONDER_IDS);

const resourceCountSchema = z.number().finite().int().min(0).max(999);

export const resourceMapSchema = z
  .object({
    brick: resourceCountSchema,
    lumber: resourceCountSchema,
    ore: resourceCountSchema,
    grain: resourceCountSchema,
    wool: resourceCountSchema
  })
  .strict();

const setupTokenSchema = z
  .number()
  .finite()
  .int()
  .min(2)
  .max(12)
  .refine((token) => token !== 7, {
    message: "validation.invalid_input"
  });

const rawActionIntentSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("place_initial_settlement"),
      vertexId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("place_initial_road"),
      edgeId: idSchema,
      routeType: routeBuildTypeSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("discard_resources"),
      resources: resourceMapSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("roll_dice")
    })
    .strict(),
  z
    .object({
      type: z.literal("build_road"),
      edgeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("build_ship"),
      edgeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("move_ship"),
      fromEdgeId: idSchema,
      toEdgeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("build_settlement"),
      vertexId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("build_city"),
      vertexId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("buy_development_card")
    })
    .strict(),
  z
    .object({
      type: z.literal("play_knight")
    })
    .strict(),
  z
    .object({
      type: z.literal("play_road_building")
    })
    .strict(),
  z
    .object({
      type: z.literal("place_free_road"),
      edgeId: idSchema,
      routeType: routeBuildTypeSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("finish_road_building")
    })
    .strict(),
  z
    .object({
      type: z.literal("play_year_of_plenty"),
      resources: z.tuple([resourceSchema, resourceSchema])
    })
    .strict(),
  z
    .object({
      type: z.literal("play_monopoly"),
      resource: resourceSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("move_robber"),
      tileId: idSchema,
      targetPlayerId: idSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("move_pirate"),
      tileId: idSchema,
      targetPlayerId: idSchema.optional(),
      stealType: pirateStealTypeSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("steal_on_seven"),
      targetPlayerId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("choose_gold_resource"),
      resources: z.array(resourceSchema).min(1).max(20)
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_place_tile"),
      tileId: idSchema,
      terrain: tileTerrainSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_clear_tile"),
      tileId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_place_token"),
      tileId: idSchema,
      token: setupTokenSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_clear_token"),
      tileId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_place_port"),
      edgeId: idSchema,
      portType: portTypeSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_clear_port"),
      edgeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("scenario_setup_set_ready"),
      ready: z.boolean()
    })
    .strict(),
  z
    .object({
      type: z.literal("place_port_token"),
      edgeId: idSchema.optional(),
      vertexId: idSchema.optional(),
      portType: portTypeSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("claim_wonder"),
      wonderId: wonderIdSchema.optional(),
      vertexId: idSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("build_wonder_level"),
      wonderId: wonderIdSchema.optional(),
      vertexId: idSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("attack_fortress"),
      vertexId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("create_trade_offer"),
      toPlayerId: idSchema.nullable(),
      give: resourceMapSchema,
      want: resourceMapSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("accept_trade_offer"),
      tradeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("decline_trade_offer"),
      tradeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("withdraw_trade_offer"),
      tradeId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("maritime_trade"),
      give: resourceSchema,
      receive: resourceMapSchema,
      giveCount: z.number().finite().int().min(1).max(100)
    })
    .strict(),
  z
    .object({
      type: z.literal("end_turn")
    })
    .strict()
]);

function stripUndefinedEntries<T extends Record<string, unknown>>(value: T): T {
  const cleaned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) {
      cleaned[key] = entry;
    }
  }
  return cleaned as T;
}

export const actionIntentSchema = rawActionIntentSchema
  .superRefine((action, ctx) => {
    if (action.type === "place_port_token") {
      if (action.edgeId === undefined && action.vertexId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "validation.invalid_input"
        });
      }
      return;
    }

    if (action.type === "claim_wonder" || action.type === "build_wonder_level") {
      if (action.wonderId === undefined && action.vertexId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "validation.invalid_input"
        });
      }
    }
  })
  .transform((action): ActionIntent => stripUndefinedEntries(action) as ActionIntent);

const rawClientMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("room.subscribe"),
      roomId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("match.reconnect"),
      matchId: idSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("match.unsubscribe"),
      matchId: idSchema.optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("client.ping"),
      at: z.number().finite()
    })
    .strict(),
  z
    .object({
      type: z.literal("match.action"),
      matchId: idSchema,
      action: actionIntentSchema
    })
    .strict()
]);

export const clientMessageSchema = rawClientMessageSchema.transform(
  (message): ClientMessage => stripUndefinedEntries(message) as ClientMessage
);

export function extractRawActionType(parsed: unknown): string | undefined {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }

  const candidate = parsed as { type?: unknown; action?: unknown };
  if (
    candidate.type !== "match.action" ||
    !candidate.action ||
    typeof candidate.action !== "object" ||
    Array.isArray(candidate.action)
  ) {
    return undefined;
  }

  const rawType = (candidate.action as { type?: unknown }).type;
  return typeof rawType === "string" && rawType.length > 0 && rawType.length <= 128
    ? rawType
    : undefined;
}

type StripUndefinedProps<T> = T extends object
  ? {
      [K in keyof T as undefined extends T[K] ? never : K]: T[K];
    } & {
      [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
    }
  : T;

type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

const _assertActionIntentSchemaExact: AssertExact<
  StripUndefinedProps<z.infer<typeof rawActionIntentSchema>>,
  ActionIntent
> = true;
const _assertClientMessageSchemaExact: AssertExact<
  StripUndefinedProps<z.infer<typeof rawClientMessageSchema>>,
  ClientMessage
> = true;
void _assertActionIntentSchemaExact;
void _assertClientMessageSchemaExact;
