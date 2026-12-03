from __future__ import annotations

import argparse
import json
import random
import sys
from collections import Counter, deque
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_official_scenarios import (
    GENERATOR_PATH,
    build_environment,
    extract_scenario_info_entries,
    normalize_resource_name,
)

DEFAULT_OUTPUT_PATH = (
    SCRIPT_DIR.parent.parent
    / "packages"
    / "rules"
    / "src"
    / "seafarersOfficialFixedScenarioSpecs.json"
)

RESOURCE_NAME_TO_INTERNAL = {
    "field": "grain",
    "forest": "lumber",
    "hill": "brick",
    "mountain": "ore",
    "pasture": "wool",
    "generic": "generic",
}
PORT_DISTRIBUTION_ORDER = ("generic", "brick", "lumber", "ore", "grain", "wool")
# Matches board.ts CORNER_OFFSETS / resolveTileEdgeId side numbering (0..5):
#   side 0 -> (+1, 0)  connects corners 0-1
#   side 1 -> (0, +1)  connects corners 1-2
#   side 2 -> (-1, +1) connects corners 2-3
#   side 3 -> (-1, 0)  connects corners 3-4
#   side 4 -> (0, -1)  connects corners 4-5
#   side 5 -> (+1, -1) connects corners 5-0
BOARD_SIDE_NEIGHBOR_OFFSETS = (
    (1, 0),
    (0, 1),
    (-1, 1),
    (-1, 0),
    (0, -1),
    (1, -1),
)
AXIAL_NEIGHBOR_OFFSETS = BOARD_SIDE_NEIGHBOR_OFFSETS
RED_TOKENS = frozenset({6, 8})
PLAYER_COLORS_BY_COUNT: dict[int, tuple[str, ...]] = {
    3: ("red", "blue", "white"),
    4: ("red", "blue", "white", "orange"),
    5: ("red", "blue", "white", "orange", "green"),
    6: ("red", "blue", "white", "orange", "green", "purple"),
}
PLAYER_COLOR_ORDER = PLAYER_COLORS_BY_COUNT[6]
COLOR_NAME_TO_INTERNAL = {
    "red": "red",
    "blue": "blue",
    "white": "white",
    "orange": "orange",
    "green": "green",
    "brown": "purple",
    "purple": "purple",
}

# Verified clockwise closed 14-hex sea loops matching the 2025 PDFs
# (rulebook pp. 16-17 for 3-4p; rulebook-5-6 p. 10 for 5-6p).
PIRATE_FLEET_LOOP_COORDS: dict[str, tuple[str, ...]] = {
    "the-pirate-islands-34": (
        "-3:2",
        "-3:1",
        "-2:0",
        "-1:-1",
        "0:-1",
        "1:-2",
        "2:-2",
        "3:-2",
        "3:-1",
        "2:0",
        "1:0",
        "0:0",
        "-1:1",
        "-2:2",
    ),
    "the-pirate-islands-56": (
        "-3:1",
        "-2:0",
        "-1:-1",
        "0:-2",
        "1:-2",
        "2:-2",
        "3:-2",
        "3:-1",
        "2:0",
        "1:0",
        "0:0",
        "-1:1",
        "-2:2",
        "-3:2",
    ),
}
# Verified "!" safe sea hex in 5-6p Pirate Islands (rulebook-5-6 p. 10):
# sits directly west of the middle central desert (0:-1), between ore 6 (-1:-2) and ore 8 (1:-3).
PIRATE_SAFE_HEX_COORDS: dict[str, str] = {
    "the-pirate-islands-56": "0:-2",
}

PROJECT_SCENARIO_VARIANTS: dict[str, list[tuple[str, str, tuple[int, ...]]]] = {
    "heading-for-new-shores-3": [("seafarers.heading_for_new_shores", "standard", (3,))],
    "heading-for-new-shores-4": [("seafarers.heading_for_new_shores", "standard", (4,))],
    "heading-for-new-shores-56": [("seafarers.heading_for_new_shores", "extended", (5, 6))],
    "the-four-islands-3": [("seafarers.four_islands", "standard", (3,))],
    "the-four-islands-4": [("seafarers.four_islands", "standard", (4,))],
    "the-six-islands": [("seafarers.six_islands", "extended", (5, 6))],
    "through-the-desert-3": [("seafarers.through_the_desert", "standard", (3,))],
    "through-the-desert-4": [("seafarers.through_the_desert", "standard", (4,))],
    "through-the-desert-56": [("seafarers.through_the_desert", "extended", (5, 6))],
    "the-forgotten-tribe-34": [("seafarers.forgotten_tribe", "standard", (3, 4))],
    "the-forgotten-tribe-56": [("seafarers.forgotten_tribe", "extended", (5, 6))],
    "cloth-for-catan-34": [("seafarers.cloth_for_catan", "standard", (3, 4))],
    "cloth-for-catan-56": [("seafarers.cloth_for_catan", "extended", (5, 6))],
    "the-pirate-islands-34": [("seafarers.pirate_islands", "standard", (3, 4))],
    "the-pirate-islands-56": [("seafarers.pirate_islands", "extended", (5, 6))],
    "the-wonders-of-catan-34": [("seafarers.wonders_of_catan", "standard", (3, 4))],
    "the-wonders-of-catan-56": [("seafarers.wonders_of_catan", "extended", (5, 6))],
}


def parse_coord(coord: str) -> tuple[int, int]:
    q_str, r_str = coord.split(":")
    return int(q_str), int(r_str)


def format_coord(q: int, r: int) -> str:
    return f"{q}:{r}"


def coord_sort_key(coord: str) -> tuple[int, int]:
    q, r = parse_coord(coord)
    return r, q


def player_color_sort_key(color: str) -> int:
    return PLAYER_COLOR_ORDER.index(color)


def convert_edge_side(raw_side: int, is_seafarers_map: bool) -> int:
    # In generator-main.js (hexagon-gallery-seafarers), side 0..5 map to
    # board.ts side (raw_side + 4) % 6 via getSideInds vs CORNER_OFFSETS.
    return (int(raw_side) + 4) % 6 if is_seafarers_map else int(raw_side) % 6


def convert_point_corner(raw_point: int, is_seafarers_map: bool) -> int:
    # In generator-main.js (hexagon-gallery-seafarers), point i is the clockwise
    # endpoint of gen_side i, which maps to board corner ((i + 4) + 1) % 6 = (i + 5) % 6.
    return (int(raw_point) + 5) % 6 if is_seafarers_map else int(raw_point) % 6


def neighbor_across_board_side(coord: str, board_side: int) -> str:
    q, r = parse_coord(coord)
    dq, dr = BOARD_SIDE_NEIGHBOR_OFFSETS[board_side % 6]
    return format_coord(q + dq, r + dr)


def canonical_vertex_tiles(coord: str, board_corner: int) -> frozenset[str]:
    # In board.ts, corner c is shared by tile (q,r), neighbor across side (c-1)%6,
    # and neighbor across side c. This 3-tile frozenset uniquely identifies every vertex.
    return frozenset(
        {
            coord,
            neighbor_across_board_side(coord, (board_corner - 1) % 6),
            neighbor_across_board_side(coord, board_corner),
        }
    )


def canonical_edge_vertices(coord: str, board_side: int) -> tuple[frozenset[str], frozenset[str]]:
    return (
        canonical_vertex_tiles(coord, board_side % 6),
        canonical_vertex_tiles(coord, (board_side + 1) % 6),
    )


def build_layout_coords(map_info: dict[str, Any], map_class: str) -> list[str]:
    map_class_info = map_info[map_class]
    rows: list[int] = map_class_info["hexesPerRow"]

    if map_class_info.get("baseClass") == "hexagon-gallery-seafarers":
        compact_row_count = (len(rows) + 1) // 2
        plateau_count = max(0, compact_row_count - 7)
        rows = [4, 5, 6, 7, *([7] * plateau_count), 6, 5, 4]

        expected_tile_count = int(map_class_info["numTiles"])
        if sum(rows) != expected_tile_count:
            raise ValueError(
                f"Unexpected compact Seafarers row sum for {map_class}: {sum(rows)} != {expected_tile_count}"
            )

    center_row_index = len(rows) // 2
    layout_coords: list[str] = []
    q_start = 0
    previous_row_len = rows[0]

    for row_index, row_len in enumerate(rows):
        if row_index > 0 and row_len > previous_row_len:
            q_start -= row_len - previous_row_len

        r = row_index - center_row_index
        for offset in range(row_len):
            layout_coords.append(f"{q_start + offset}:{r}")

        previous_row_len = row_len

    return layout_coords


def sort_compact_seafarers_coords_for_indexing(layout_coords: list[str]) -> list[str]:
    parsed_coords = [parse_coord(coord) for coord in layout_coords]
    # Official Seafarers maps enumerate tiles by staggered half-columns, not by our
    # compact axial rows. Sorting by pointy-top screen columns reproduces that order.
    parsed_coords.sort(key=lambda coord: (2 * coord[1] + coord[0], coord[0]))
    return [format_coord(q, r) for q, r in parsed_coords]


def build_coord_by_index(
    layout_coords: list[str],
    map_class_info: dict[str, Any],
) -> dict[str, str]:
    indexed_coords = (
        sort_compact_seafarers_coords_for_indexing(layout_coords)
        if map_class_info.get("baseClass") == "hexagon-gallery-seafarers"
        else layout_coords
    )
    return {str(index): coord for index, coord in enumerate(indexed_coords, start=1)}


def iter_neighbor_coords(coord: str) -> list[str]:
    q, r = parse_coord(coord)
    return [format_coord(q + dq, r + dr) for dq, dr in AXIAL_NEIGHBOR_OFFSETS]


def normalize_port_type(value: str | None) -> str | None:
    if value is None:
        return None
    return RESOURCE_NAME_TO_INTERNAL.get(value, normalize_resource_name(value))


def normalize_token_value(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def build_port_distribution(scenario: dict[str, Any]) -> list[str]:
    harbor_pools = scenario.get("harborPools") or []
    counts = harbor_pools[0] if harbor_pools else ((scenario.get("totals") or {}).get("harbors") or {})
    distribution: list[str] = []
    for port_type in PORT_DISTRIBUTION_ORDER:
        official_name = (
            "generic"
            if port_type == "generic"
            else {
                "brick": "hill",
                "lumber": "forest",
                "ore": "mountain",
                "grain": "field",
                "wool": "pasture",
            }[port_type]
        )
        distribution.extend([port_type] * int(counts.get(official_name, 0)))
    return distribution


def collect_numeric_tokens(*token_maps: Any) -> dict[str, int]:
    merged: dict[str, int] = {}
    for token_map in token_maps:
        if not isinstance(token_map, dict):
            continue
        for tile_index, raw_value in token_map.items():
            token_value = normalize_token_value(raw_value)
            if token_value is not None:
                merged[str(tile_index)] = token_value
    return merged


def resolve_explicit_pirate_index(scenario: dict[str, Any]) -> str | None:
    pirate = scenario.get("pirate") or {}
    if pirate.get("type") == "fixed":
        return str(pirate["value"])
    return None


def terrain_at_coord(layout_coord_set: set[str], tiles: dict[str, dict[str, Any]], coord: str) -> str:
    if coord not in layout_coord_set:
        return "sea"
    return str((tiles.get(coord) or {}).get("terrain") or "sea")


def collect_land_coords(layout_coords: list[str], tiles: dict[str, dict[str, Any]]) -> set[str]:
    layout_coord_set = set(layout_coords)
    return {coord for coord in layout_coords if terrain_at_coord(layout_coord_set, tiles, coord) != "sea"}


def flood_fill_coords(seed_coords: set[str], allowed_coords: set[str]) -> set[str]:
    seeds = [coord for coord in seed_coords if coord in allowed_coords]
    discovered = set(seeds)
    queue = deque(seeds)

    while queue:
        current = queue.popleft()
        for neighbor in iter_neighbor_coords(current):
            if neighbor not in allowed_coords or neighbor in discovered:
                continue
            discovered.add(neighbor)
            queue.append(neighbor)

    return discovered


def collect_connected_components(coords: set[str]) -> list[list[str]]:
    remaining = set(coords)
    components: list[list[str]] = []
    while remaining:
        seed = min(remaining, key=coord_sort_key)
        component = flood_fill_coords({seed}, remaining)
        remaining -= component
        components.append(sorted(component, key=coord_sort_key))
    components.sort(key=lambda comp: (-len(comp), coord_sort_key(comp[0])))
    return components


def assign_pool_tokens_no_adjacent_reds(
    target_coords: list[str],
    token_pool: list[int],
    existing_tokens_by_coord: dict[str, int],
    terrain_by_coord: dict[str, str],
    rng: random.Random,
) -> dict[str, int]:
    if len(target_coords) != len(token_pool):
        raise ValueError(
            f"Pool token count mismatch: {len(target_coords)} target tiles, {len(token_pool)} tokens."
        )

    red_tokens = [token for token in token_pool if token in RED_TOKENS]
    other_tokens = [token for token in token_pool if token not in RED_TOKENS]
    all_target_set = set(target_coords)

    for _attempt in range(512):
        assigned = dict(existing_tokens_by_coord)
        available = list(target_coords)
        rng.shuffle(available)
        ordered_reds = list(red_tokens)
        rng.shuffle(ordered_reds)
        ordered_others = list(other_tokens)
        rng.shuffle(ordered_others)

        valid = True
        for token in ordered_reds:
            chosen: str | None = None
            for coord in available:
                if terrain_by_coord.get(coord) == "gold":
                    continue
                if any(
                    assigned.get(neighbor) in RED_TOKENS
                    for neighbor in iter_neighbor_coords(coord)
                ):
                    continue
                chosen = coord
                break
            if chosen is None:
                valid = False
                break
            assigned[chosen] = token
            available.remove(chosen)

        if not valid:
            continue

        for coord, token in zip(available, ordered_others):
            assigned[coord] = token

        return {coord: assigned[coord] for coord in all_target_set}

    raise ValueError("Unable to assign deterministic non-adjacent red tokens for scenario pool.")


def populate_unassigned_hex_pools(
    official_key: str,
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    explicit_resources: dict[str, str],
    tiles: dict[str, dict[str, Any]],
) -> list[list[str]]:
    hex_pools = scenario.get("hexPools")
    pools = scenario.get("pools")
    if not isinstance(hex_pools, dict) or not isinstance(pools, list):
        return []

    indices_by_pool: dict[int, list[str]] = {}
    for raw_index, raw_pool_id in hex_pools.items():
        tile_index = str(raw_index)
        if tile_index in tip_indices:
            continue
        pool_id = int(raw_pool_id)
        indices_by_pool.setdefault(pool_id, []).append(tile_index)

    variable_pool_groups: list[list[str]] = []
    for pool_id in sorted(indices_by_pool.keys()):
        if pool_id < 0 or pool_id >= len(pools):
            continue
        pool_def = pools[pool_id]
        if not isinstance(pool_def, dict):
            continue
        pool_indices = sorted(indices_by_pool[pool_id], key=int)
        unassigned_indices = [idx for idx in pool_indices if idx not in explicit_resources]
        if not unassigned_indices:
            continue

        raw_resources = pool_def.get("resources") or {}
        if not isinstance(raw_resources, dict):
            continue
        terrain_pool: list[str] = []
        for raw_terrain in sorted(raw_resources.keys()):
            terrain = normalize_resource_name(str(raw_terrain))
            terrain_pool.extend([terrain] * int(raw_resources[raw_terrain]))

        # Skip partially populated pools (e.g. Heading 5-6p pool 1 where the 10 land hexes
        # are in recommendedFixed and only the 2 remaining sea hexes are omitted).
        if len(terrain_pool) != len(unassigned_indices):
            continue
        if all(terrain == "sea" for terrain in terrain_pool):
            continue

        raw_tokens = pool_def.get("tokens") or {}
        token_pool: list[int] = []
        if isinstance(raw_tokens, dict):
            for raw_token in sorted(raw_tokens.keys(), key=lambda key: int(key)):
                token = normalize_token_value(raw_token)
                if token is not None:
                    token_pool.extend([token] * int(raw_tokens[raw_token]))

        rng = random.Random(f"hexagonia-official-fixed:{official_key}:pool-{pool_id}")
        shuffled_terrains = list(terrain_pool)
        rng.shuffle(shuffled_terrains)

        pool_coords = [coord_by_index[idx] for idx in unassigned_indices]
        terrain_by_coord: dict[str, str] = {}
        token_target_coords: list[str] = []
        for tile_index, terrain in zip(unassigned_indices, shuffled_terrains):
            coord = coord_by_index[tile_index]
            terrain_by_coord[coord] = terrain
            tiles[coord] = {"terrain": terrain}
            if terrain not in {"sea", "desert"}:
                token_target_coords.append(coord)

        if token_pool:
            existing_tokens = {
                coord: int(tile["token"])
                for coord, tile in tiles.items()
                if isinstance(tile.get("token"), int)
            }
            assigned_tokens = assign_pool_tokens_no_adjacent_reds(
                token_target_coords,
                token_pool,
                existing_tokens,
                terrain_by_coord,
                rng,
            )
            for coord, token in assigned_tokens.items():
                tiles[coord]["token"] = token

        variable_pool_groups.append(sorted(pool_coords, key=coord_sort_key))

    return variable_pool_groups


def resolve_robber_coord(
    official_key: str,
    scenario: dict[str, Any],
    layout_coords: list[str],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    tiles: dict[str, dict[str, Any]],
) -> str | None:
    if official_key.startswith("the-pirate-islands"):
        return None

    layout_coord_set = set(layout_coords)
    index_by_coord = {
        coord: idx for idx, coord in coord_by_index.items() if idx not in tip_indices
    }

    def is_valid_robber_coord(coord: str) -> bool:
        return (
            coord in layout_coord_set
            and terrain_at_coord(layout_coord_set, tiles, coord) != "sea"
        )

    def find_by_terrain_and_token(terrain: str, token: int) -> str | None:
        matches = [
            coord
            for coord in layout_coords
            if (tiles.get(coord) or {}).get("terrain") == terrain
            and (tiles.get(coord) or {}).get("token") == token
        ]
        if not matches:
            return None
        matches.sort(key=lambda c: int(index_by_coord[c]))
        return matches[0]

    def find_middle_desert() -> str | None:
        deserts = [
            coord
            for coord in layout_coords
            if (tiles.get(coord) or {}).get("terrain") == "desert"
        ]
        if not deserts:
            return None
        deserts.sort(key=lambda c: int(index_by_coord[c]))
        return deserts[len(deserts) // 2]

    def find_first_token_12() -> str | None:
        twelves = [
            coord
            for coord in layout_coords
            if is_valid_robber_coord(coord) and (tiles.get(coord) or {}).get("token") == 12
        ]
        if not twelves:
            return None
        twelves.sort(key=lambda c: int(index_by_coord[c]))
        return twelves[0]

    # Explicit 2025 rulebook robber placements that override missing/invalid generator-main.js entries.
    if official_key == "heading-for-new-shores-3":
        coord = find_by_terrain_and_token("brick", 12)
        if coord is None:
            raise ValueError("heading-for-new-shores-3 missing brick 12 tile for robber.")
        return coord

    if official_key == "heading-for-new-shores-56":
        coord = find_middle_desert()
        if coord is None:
            raise ValueError("heading-for-new-shores-56 missing main-island desert for robber.")
        return coord

    if official_key == "the-four-islands-4":
        coord = find_by_terrain_and_token("grain", 12)
        if coord is None:
            raise ValueError("the-four-islands-4 missing grain 12 tile for robber.")
        return coord

    if official_key == "the-six-islands":
        coord = find_by_terrain_and_token("wool", 12)
        if coord is None:
            raise ValueError("the-six-islands missing wool 12 tile for robber.")
        return coord

    if official_key in {
        "heading-for-new-shores-4",
        "through-the-desert-3",
        "through-the-desert-4",
        "through-the-desert-56",
        "the-wonders-of-catan-34",
        "the-wonders-of-catan-56",
    }:
        coord = find_middle_desert()
        if coord is None:
            raise ValueError(f"{official_key} missing desert tile for robber.")
        return coord

    recommended_fixed = scenario.get("recommendedFixed") or {}
    explicit_recommended = recommended_fixed.get("robber")
    if isinstance(explicit_recommended, (str, int)):
        idx = str(explicit_recommended)
        if idx not in tip_indices and idx in coord_by_index:
            coord = coord_by_index[idx]
            if is_valid_robber_coord(coord):
                return coord

    robber = scenario.get("robber") or {}
    if robber.get("type") == "fixed":
        idx = str(robber["value"])
        if idx not in tip_indices and idx in coord_by_index:
            coord = coord_by_index[idx]
            if is_valid_robber_coord(coord):
                return coord

    return find_middle_desert() or find_first_token_12()


def build_tile_specs(
    official_key: str,
    scenario: dict[str, Any],
    layout_coords: list[str],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
) -> tuple[dict[str, dict[str, Any]], list[list[str]]]:
    fixed = scenario.get("fixed") or {}
    recommended_fixed = scenario.get("recommendedFixed") or {}
    fixed_resources = fixed.get("resources") or {}
    recommended_resources = recommended_fixed.get("resources") or {}
    numeric_tokens = collect_numeric_tokens(
        fixed.get("tokens") or {},
        recommended_fixed.get("tokens") or {},
        recommended_fixed.get("token") or {},
    )
    explicit_pirate_index = resolve_explicit_pirate_index(scenario)

    explicit_resources: dict[str, str] = {}
    for resource_map in (fixed_resources, recommended_resources):
        for tile_index, raw_resource in resource_map.items():
            idx = str(tile_index)
            terrain = normalize_resource_name(str(raw_resource))
            if idx in tip_indices:
                if terrain != "sea":
                    raise ValueError(
                        f"Tip cutout index {idx} in {official_key} has non-sea terrain {terrain!r}."
                    )
                continue
            explicit_resources[idx] = terrain

    hidden_indices = sorted(
        [tile_index for tile_index, terrain in explicit_resources.items() if terrain == "reveal"],
        key=int,
    )

    tiles: dict[str, dict[str, Any]] = {}
    for tile_index, terrain in explicit_resources.items():
        if terrain == "reveal":
            continue
        coord = coord_by_index[tile_index]
        tile: dict[str, Any] = {"terrain": terrain}
        token = numeric_tokens.get(tile_index)
        if token is not None:
            tile["token"] = token
        if explicit_pirate_index == tile_index:
            tile["kind"] = "sea"
            tile["occupant"] = "pirate"
        tiles[coord] = tile

    # Only emit on-board pirate occupant when pirate is NOT on a trimmed sea-frame tip cutout.
    if (
        explicit_pirate_index
        and explicit_pirate_index not in tip_indices
        and explicit_pirate_index not in explicit_resources
    ):
        coord = coord_by_index[explicit_pirate_index]
        tiles[coord] = {"terrain": "sea", "kind": "sea", "occupant": "pirate"}

    variable_pool_groups = populate_unassigned_hex_pools(
        official_key,
        scenario,
        coord_by_index,
        tip_indices,
        explicit_resources,
        tiles,
    )

    if hidden_indices:
        layout_coord_set = set(layout_coords)
        hidden_coords = [coord_by_index[tile_index] for tile_index in hidden_indices]
        hidden_coord_set = set(hidden_coords)

        visible_counts: Counter[str] = Counter()
        for coord in layout_coords:
            if coord in hidden_coord_set:
                continue
            visible_counts[terrain_at_coord(layout_coord_set, tiles, coord)] += 1

        hidden_terrain_pool: list[str] = []
        for raw_terrain, raw_count in ((scenario.get("totals") or {}).get("resources") or {}).items():
            if raw_terrain == "reveal":
                continue
            terrain = normalize_resource_name(str(raw_terrain))
            hidden_count = int(raw_count) - visible_counts[terrain]
            if hidden_count > 0:
                hidden_terrain_pool.extend([terrain] * hidden_count)

        visible_token_counts: Counter[int] = Counter(
            tile["token"] for tile in tiles.values() if isinstance(tile.get("token"), int)
        )
        hidden_token_pool: list[int] = []
        for raw_token, raw_count in ((scenario.get("totals") or {}).get("tokens") or {}).items():
            token = int(raw_token)
            hidden_count = int(raw_count) - visible_token_counts[token]
            if hidden_count > 0:
                hidden_token_pool.extend([token] * hidden_count)

        if len(hidden_coords) != len(hidden_terrain_pool):
            raise ValueError(
                f"Fog coord count mismatch for {scenario['name']}: {len(hidden_coords)} coords, {len(hidden_terrain_pool)} terrains."
            )

        expected_hidden_token_count = sum(
            1 for terrain in hidden_terrain_pool if terrain not in {"sea", "desert", "gold"}
        )
        if len(hidden_token_pool) != expected_hidden_token_count:
            raise ValueError(
                f"Fog token count mismatch for {scenario['name']}: {expected_hidden_token_count} expected, {len(hidden_token_pool)} available."
            )

        hidden_token_index = 0
        for tile_index, terrain in zip(hidden_indices, hidden_terrain_pool):
            coord = coord_by_index[tile_index]
            tile = {
                "terrain": terrain,
                "hidden": True,
                "kind": "fog",
            }
            if terrain not in {"sea", "desert", "gold"}:
                tile["token"] = hidden_token_pool[hidden_token_index]
                hidden_token_index += 1
            if explicit_pirate_index == tile_index:
                tile["occupant"] = "pirate"
            tiles[coord] = tile

        if hidden_token_index != len(hidden_token_pool):
            raise ValueError(f"Unused fog tokens while building {scenario['name']}.")

    robber_coord = resolve_robber_coord(
        official_key,
        scenario,
        layout_coords,
        coord_by_index,
        tip_indices,
        tiles,
    )
    if robber_coord is not None:
        if robber_coord not in tiles:
            raise ValueError(f"Robber coord {robber_coord} missing from tiles for {official_key}.")
        tiles[robber_coord]["robber"] = True

    return tiles, variable_pool_groups


def collect_port_refs(
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    harbors = (scenario.get("recommendedFixed") or {}).get("harbors") or {}
    refs: list[dict[str, Any]] = []
    for tile_index, placements in harbors.items():
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Port references trimmed tip tile {idx} in {scenario['name']}.")
        for placement in placements:
            raw_side, raw_type = placement
            ref: dict[str, Any] = {
                "tileCoord": coord_by_index[idx],
                "side": convert_edge_side(int(raw_side), is_seafarers_map),
            }
            port_type = normalize_port_type(raw_type)
            if port_type is not None:
                ref["type"] = port_type
            refs.append(ref)
    return refs


def build_ports(
    official_key: str,
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    layout_coords: list[str],
    tiles: dict[str, dict[str, Any]],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    ports = collect_port_refs(scenario, coord_by_index, tip_indices, is_seafarers_map)
    port_distribution = build_port_distribution(scenario)

    # Assign deterministic types from port_distribution to any untyped ports so fixed
    # scenarios always provide complete typed ports.
    untyped_indices = [idx for idx, port in enumerate(ports) if "type" not in port]
    if untyped_indices:
        remaining_counts = Counter(port_distribution)
        for port in ports:
            port_type = port.get("type")
            if port_type is not None:
                remaining_counts[port_type] -= 1
                if remaining_counts[port_type] < 0:
                    raise ValueError(
                        f"Port type {port_type!r} count exceeds distribution in {official_key}."
                    )
        remaining_types: list[str] = []
        for port_type in PORT_DISTRIBUTION_ORDER:
            remaining_types.extend([port_type] * remaining_counts[port_type])
        if len(remaining_types) != len(untyped_indices):
            raise ValueError(
                f"Untyped port mismatch in {official_key}: {len(untyped_indices)} untyped ports, {len(remaining_types)} remaining types."
            )
        rng = random.Random(f"hexagonia-official-ports:{official_key}")
        rng.shuffle(remaining_types)
        for port_index, port_type in zip(untyped_indices, remaining_types):
            ports[port_index]["type"] = port_type

    # Verify every port lies on a coastal edge (tile is land and neighbor across side is sea/off-board).
    layout_coord_set = set(layout_coords)
    for port in ports:
        tile_terrain = terrain_at_coord(layout_coord_set, tiles, port["tileCoord"])
        across_coord = neighbor_across_board_side(port["tileCoord"], port["side"])
        across_terrain = terrain_at_coord(layout_coord_set, tiles, across_coord)
        if tile_terrain == "sea" or across_terrain != "sea":
            raise ValueError(
                f"Port on {port['tileCoord']} side {port['side']} in {official_key} is not coastal "
                f"(tile={tile_terrain}, across {across_coord}={across_terrain})."
            )

    return ports


def build_edge_refs(
    token_map: Any,
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    refs: list[dict[str, Any]] = []
    if not isinstance(token_map, dict):
        return refs
    for tile_index, placements in sorted(token_map.items(), key=lambda entry: int(entry[0])):
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Edge marker references trimmed tip tile {idx}.")
        coord = coord_by_index[idx]
        for placement in placements:
            refs.append(
                {
                    "tileCoord": coord,
                    "side": convert_edge_side(int(placement["side"]), is_seafarers_map),
                }
            )
    return refs


def build_colored_point_refs(
    token_map: Any,
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    refs: list[dict[str, Any]] = []
    if not isinstance(token_map, dict):
        return refs
    for tile_index, placements in sorted(token_map.items(), key=lambda entry: int(entry[0])):
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Point token references trimmed tip tile {idx}.")
        coord = coord_by_index[idx]
        for placement in placements:
            if not str(placement.get("positionType") or "").startswith("point"):
                continue
            color = COLOR_NAME_TO_INTERNAL.get(str(placement.get("color")))
            if color is None:
                continue
            refs.append(
                {
                    "tileIndex": idx,
                    "color": color,
                    "ref": {
                        "tileCoord": coord,
                        "corner": convert_point_corner(int(placement["side"]), is_seafarers_map),
                    },
                }
            )
    return refs


def build_colored_edge_refs(
    token_map: Any,
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    refs: list[dict[str, Any]] = []
    if not isinstance(token_map, dict):
        return refs
    for tile_index, placements in sorted(token_map.items(), key=lambda entry: int(entry[0])):
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Edge token references trimmed tip tile {idx}.")
        coord = coord_by_index[idx]
        for placement in placements:
            if not str(placement.get("positionType") or "").startswith("side"):
                continue
            color = COLOR_NAME_TO_INTERNAL.get(str(placement.get("color")))
            if color is None:
                continue
            refs.append(
                {
                    "tileIndex": idx,
                    "color": color,
                    "ref": {
                        "tileCoord": coord,
                        "side": convert_edge_side(int(placement["side"]), is_seafarers_map),
                    },
                }
            )
    return refs


def extract_forbidden_numbers_by_coord(
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
) -> dict[str, list[int]]:
    disallowed = scenario.get("disallowed")
    if not isinstance(disallowed, dict):
        return {}
    hexes = disallowed.get("hexes")
    if not isinstance(hexes, dict):
        return {}

    result: dict[str, list[int]] = {}
    for tile_index, raw_rule in hexes.items():
        idx = str(tile_index)
        if idx in tip_indices or idx not in coord_by_index:
            continue
        raw_tokens: Any = raw_rule
        if isinstance(raw_rule, dict):
            if "tokens" in raw_rule or "token" in raw_rule:
                raw_tokens = raw_rule.get("tokens") or raw_rule.get("token") or []
            else:
                raw_tokens = [key for key, value in raw_rule.items() if value]
        if not isinstance(raw_tokens, list):
            continue
        tokens = sorted(
            {
                token
                for raw_token in raw_tokens
                if (token := normalize_token_value(raw_token)) is not None
            }
        )
        if tokens:
            result[coord_by_index[idx]] = tokens
    return result


def build_forgotten_tribe_markers(
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    markers: list[dict[str, Any]] = []
    for ref in build_edge_refs(
        scenario.get("catanChitTokens"), coord_by_index, tip_indices, is_seafarers_map
    ):
        markers.append({"type": "forgotten_tribe_vp", "ref": ref})
    for ref in build_edge_refs(
        scenario.get("developmentCardTokens"), coord_by_index, tip_indices, is_seafarers_map
    ):
        markers.append({"type": "forgotten_tribe_development", "ref": ref})

    port_types = build_port_distribution(scenario)
    port_refs = collect_port_refs(scenario, coord_by_index, tip_indices, is_seafarers_map)
    if len(port_refs) != len(port_types):
        raise ValueError(
            f"Forgotten Tribe port count mismatch for {scenario['name']}: {len(port_refs)} refs, {len(port_types)} types."
        )
    for port_type, ref in zip(port_types, port_refs):
        edge_ref = {"tileCoord": ref["tileCoord"], "side": ref["side"]}
        markers.append({"type": "forgotten_tribe_port", "ref": edge_ref, "portType": port_type})
    return markers


def build_cloth_sites(
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    is_seafarers_map: bool,
) -> list[dict[str, Any]]:
    sites: list[dict[str, Any]] = []
    fixed_tokens = (scenario.get("fixed") or {}).get("tokens") or {}
    catan_chit_tokens = scenario.get("catanChitTokens") or {}
    for tile_index, placements in sorted(catan_chit_tokens.items(), key=lambda entry: int(entry[0])):
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Cloth village references trimmed tip tile {idx}.")
        coord = coord_by_index[idx]
        token_values = fixed_tokens.get(idx)
        if not isinstance(token_values, list) or len(token_values) != len(placements):
            raise ValueError(
                f"Cloth village token count mismatch for {scenario['name']} tile {tile_index}: "
                f"{len(placements)} placements, {0 if not isinstance(token_values, list) else len(token_values)} tokens."
            )
        numeric_tokens: list[int] = []
        for raw_token in token_values:
            token = normalize_token_value(raw_token)
            if token is None:
                raise ValueError(
                    f"Invalid cloth village token {raw_token!r} for {scenario['name']} tile {tile_index}."
                )
            numeric_tokens.append(token)
        for placement, number_token in zip(placements, numeric_tokens):
            sites.append(
                {
                    "type": "village",
                    "edgeRef": {
                        "tileCoord": coord,
                        "side": convert_edge_side(int(placement["side"]), is_seafarers_map),
                    },
                    "numberToken": number_token,
                }
            )
    return sites


def build_pirate_fleet_loop(
    official_key: str,
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    layout_coords: list[str],
    tiles: dict[str, dict[str, Any]],
) -> tuple[list[str], str | None]:
    pirate_index = resolve_explicit_pirate_index(scenario)
    if pirate_index is None:
        raise ValueError(f"Missing pirate start tile for {official_key}.")
    pirate_coord = coord_by_index[pirate_index]

    loop_coords = list(PIRATE_FLEET_LOOP_COORDS[official_key])
    layout_coord_set = set(layout_coords)
    if len(loop_coords) != len(set(loop_coords)):
        raise ValueError(f"Duplicate coords in pirateFleetPath for {official_key}.")
    if loop_coords[0] != pirate_coord:
        raise ValueError(
            f"pirateFleetPath for {official_key} starts at {loop_coords[0]}, expected pirate start {pirate_coord}."
        )

    for index, coord in enumerate(loop_coords):
        if coord not in layout_coord_set:
            raise ValueError(f"pirateFleetPath coord {coord} not in layoutCoords for {official_key}.")
        if terrain_at_coord(layout_coord_set, tiles, coord) != "sea":
            raise ValueError(f"pirateFleetPath coord {coord} is not sea in {official_key}.")
        next_coord = loop_coords[(index + 1) % len(loop_coords)]
        if next_coord not in iter_neighbor_coords(coord):
            raise ValueError(
                f"pirateFleetPath step {coord} -> {next_coord} is not adjacent in {official_key}."
            )

    safe_coord = PIRATE_SAFE_HEX_COORDS.get(official_key)
    if safe_coord is not None and safe_coord not in loop_coords:
        raise ValueError(f"pirateSafeHexCoord {safe_coord} is not in pirateFleetPath for {official_key}.")

    return loop_coords, safe_coord


def build_pirate_features(
    official_key: str,
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    layout_coords: list[str],
    tiles: dict[str, dict[str, Any]],
    is_seafarers_map: bool,
) -> tuple[list[dict[str, Any]], list[list[str]], list[str], str | None, list[dict[str, Any]]]:
    expected_color_count = 6 if official_key.endswith("-56") else 4
    expected_colors = set(PLAYER_COLORS_BY_COUNT[expected_color_count])
    land_coords = collect_land_coords(layout_coords, tiles)

    # In generator-main.js, catanChitTokens identifies the WEST Pirate Fortress tiles,
    # circleTokens identifies the inner WEST Beachhead Landings, and the remaining
    # settlementShapeTokens + shipTokens identify the EAST Main Island starting pieces.
    fortress_tile_indices = {str(key) for key in (scenario.get("catanChitTokens") or {}).keys()}
    all_settlement_refs = build_colored_point_refs(
        scenario.get("settlementShapeTokens"), coord_by_index, tip_indices, is_seafarers_map
    )
    fortress_refs = [
        entry for entry in all_settlement_refs if entry["tileIndex"] in fortress_tile_indices
    ]
    starting_settlement_refs = [
        entry for entry in all_settlement_refs if entry["tileIndex"] not in fortress_tile_indices
    ]
    landing_refs = build_colored_point_refs(
        scenario.get("circleTokens"), coord_by_index, tip_indices, is_seafarers_map
    )
    starting_ship_refs = build_colored_edge_refs(
        scenario.get("shipTokens"), coord_by_index, tip_indices, is_seafarers_map
    )

    home_seed_tiles = {entry["ref"]["tileCoord"] for entry in starting_settlement_refs}
    home_group = flood_fill_coords(home_seed_tiles, land_coords)
    if not home_group:
        raise ValueError(f"Failed to flood-fill eastern main island for {official_key}.")

    for name, entries in (
        ("landing", landing_refs),
        ("fortress", fortress_refs),
        ("starting settlement", starting_settlement_refs),
        ("starting ship", starting_ship_refs),
    ):
        colors = {entry["color"] for entry in entries}
        if len(entries) != expected_color_count or colors != expected_colors:
            raise ValueError(
                f"Unexpected {name} entries for {official_key}: count={len(entries)}, colors={sorted(colors)}."
            )

    landing_refs.sort(key=lambda entry: player_color_sort_key(entry["color"]))
    fortress_refs.sort(key=lambda entry: player_color_sort_key(entry["color"]))
    starting_settlement_refs.sort(key=lambda entry: player_color_sort_key(entry["color"]))
    starting_ship_refs.sort(key=lambda entry: player_color_sort_key(entry["color"]))

    landing_by_color = {entry["color"]: entry["ref"] for entry in landing_refs}
    fortress_by_color = {entry["color"]: entry["ref"] for entry in fortress_refs}
    ship_by_color = {entry["color"]: entry["ref"] for entry in starting_ship_refs}

    # Verify landing != fortress, fortresses are off the home island, and every vertex touches land.
    for color in PLAYER_COLORS_BY_COUNT[expected_color_count]:
        landing_v = canonical_vertex_tiles(
            landing_by_color[color]["tileCoord"], landing_by_color[color]["corner"]
        )
        fortress_v = canonical_vertex_tiles(
            fortress_by_color[color]["tileCoord"], fortress_by_color[color]["corner"]
        )
        if landing_v == fortress_v:
            raise ValueError(f"Landing and fortress overlap for color {color} in {official_key}.")
        if not (landing_v & land_coords):
            raise ValueError(f"Landing for color {color} in {official_key} does not touch land.")
        if not (fortress_v & land_coords):
            raise ValueError(f"Fortress for color {color} in {official_key} does not touch land.")
        if fortress_by_color[color]["tileCoord"] in home_group:
            raise ValueError(f"Fortress for color {color} in {official_key} landed on home island.")

    sites: list[dict[str, Any]] = []
    for entry in landing_refs:
        sites.append(
            {
                "type": "landing",
                "color": entry["color"],
                "ref": entry["ref"],
            }
        )
    for entry in fortress_refs:
        sites.append(
            {
                "type": "fortress",
                "color": entry["color"],
                "ref": entry["ref"],
                "pirateLairCount": 3,
            }
        )

    initial_placements: list[dict[str, Any]] = []
    for entry in starting_settlement_refs:
        color = entry["color"]
        settlement_ref = entry["ref"]
        ship_ref = ship_by_color[color]
        if settlement_ref["tileCoord"] not in home_group:
            raise ValueError(
                f"Starting settlement for {color} in {official_key} is not on the eastern home island."
            )
        settlement_vertex = canonical_vertex_tiles(
            settlement_ref["tileCoord"], settlement_ref["corner"]
        )
        ship_vertices = canonical_edge_vertices(ship_ref["tileCoord"], ship_ref["side"])
        if settlement_vertex not in ship_vertices:
            raise ValueError(
                f"Starting ship {ship_ref} does not touch starting settlement {settlement_ref} for {color} in {official_key}."
            )
        initial_placements.append(
            {
                "color": color,
                "settlementRef": settlement_ref,
                "shipRef": ship_ref,
            }
        )

    foreign_components = collect_connected_components(land_coords - home_group)
    logical_island_groups = [sorted(home_group, key=coord_sort_key), *foreign_components]

    pirate_fleet_path, pirate_safe_hex_coord = build_pirate_fleet_loop(
        official_key,
        scenario,
        coord_by_index,
        layout_coords,
        tiles,
    )

    return (
        sites,
        logical_island_groups,
        pirate_fleet_path,
        pirate_safe_hex_coord,
        initial_placements,
    )


def build_wonders_features(
    official_key: str,
    scenario: dict[str, Any],
    coord_by_index: dict[str, str],
    tip_indices: set[str],
    layout_coords: list[str],
    tiles: dict[str, dict[str, Any]],
    is_seafarers_map: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    is_extended = official_key.endswith("-56")
    land_coords = collect_land_coords(layout_coords, tiles)

    brown_refs: list[dict[str, Any]] = []
    purple_refs_by_tile: dict[str, list[dict[str, Any]]] = {}
    square_tokens = scenario.get("squareTokens") or {}
    for tile_index, placements in sorted(square_tokens.items(), key=lambda entry: int(entry[0])):
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Wonder square token references trimmed tip tile {idx}.")
        coord = coord_by_index[idx]
        for placement in placements:
            color = str(placement.get("color") or "")
            ref = {
                "tileCoord": coord,
                "corner": convert_point_corner(int(placement["side"]), is_seafarers_map),
            }
            if color == "brown":
                brown_refs.append(ref)
            elif color == "purple":
                purple_refs_by_tile.setdefault(coord, []).append(ref)
            else:
                raise ValueError(
                    f"Unexpected squareTokens color {color!r} in {official_key} tile {idx}."
                )

    blocked_refs: list[dict[str, Any]] = []
    exclamation_tokens = scenario.get("exclamationTokens") or {}
    for tile_index, placements in sorted(exclamation_tokens.items(), key=lambda entry: int(entry[0])):
        idx = str(tile_index)
        if idx in tip_indices:
            raise ValueError(f"Wonder exclamation token references trimmed tip tile {idx}.")
        coord = coord_by_index[idx]
        for placement in placements:
            blocked_refs.append(
                {
                    "tileCoord": coord,
                    "corner": convert_point_corner(int(placement["side"]), is_seafarers_map),
                }
            )

    if len(brown_refs) != 5:
        raise ValueError(f"Expected 5 Great Wall markers in {official_key}, got {len(brown_refs)}.")

    # Sort purple strait groups by axial q ascending:
    # - In 3-4p, the single strait is (-3:0) -> Great Bridge (2 markers).
    # - In 5-6p, south strait (-3:1, q=-3) is Great Bridge (2 markers) and
    #   north strait (3:-2, q=+3) is Lighthouse (2 markers), matching rulebook-5-6 p. 11.
    ordered_purple_coords = sorted(purple_refs_by_tile.keys(), key=lambda c: parse_coord(c)[0])
    if is_extended:
        if len(ordered_purple_coords) != 2:
            raise ValueError(
                f"Expected 2 purple strait groups in {official_key}, got {ordered_purple_coords}."
            )
        bridge_refs = purple_refs_by_tile[ordered_purple_coords[0]]
        lighthouse_refs = purple_refs_by_tile[ordered_purple_coords[1]]
        if len(bridge_refs) != 2 or len(lighthouse_refs) != 2:
            raise ValueError(
                f"Expected 2 Bridge + 2 Lighthouse markers in {official_key}, got {len(bridge_refs)} and {len(lighthouse_refs)}."
            )
        if len(blocked_refs) != 8:
            raise ValueError(
                f"Expected 8 'x' blocked markers in {official_key}, got {len(blocked_refs)}."
            )
    else:
        if len(ordered_purple_coords) != 1:
            raise ValueError(
                f"Expected 1 purple strait group in {official_key}, got {ordered_purple_coords}."
            )
        bridge_refs = purple_refs_by_tile[ordered_purple_coords[0]]
        lighthouse_refs = []
        if len(bridge_refs) != 2:
            raise ValueError(
                f"Expected 2 Great Bridge markers in {official_key}, got {len(bridge_refs)}."
            )
        if len(blocked_refs) != 4:
            raise ValueError(
                f"Expected 4 'x' blocked markers in {official_key}, got {len(blocked_refs)}."
            )

    # Verify every marker vertex touches at least one land tile and each wonder's markers are distinct.
    for label, ref_group in (
        ("great_wall", brown_refs),
        ("great_bridge", bridge_refs),
        ("lighthouse", lighthouse_refs),
        ("x_block", blocked_refs),
    ):
        seen_vertices: set[frozenset[str]] = set()
        for ref in ref_group:
            vertex = canonical_vertex_tiles(ref["tileCoord"], ref["corner"])
            if not (vertex & land_coords):
                raise ValueError(
                    f"Wonder marker ({label}) at {ref} in {official_key} does not touch any land tile."
                )
            if vertex in seen_vertices:
                raise ValueError(
                    f"Duplicate wonder marker ({label}) vertex at {ref} in {official_key}."
                )
            seen_vertices.add(vertex)

    sites: list[dict[str, Any]] = [
        {
            "type": "wonder",
            "wonderId": "great_wall",
            "ref": brown_refs[0],
            "markerRefs": brown_refs,
        },
        {
            "type": "wonder",
            "wonderId": "great_bridge",
            "ref": bridge_refs[0],
            "markerRefs": bridge_refs,
        },
        {
            "type": "wonder",
            "wonderId": "grand_monument",
            "offBoard": True,
        },
        {
            "type": "wonder",
            "wonderId": "grand_theater",
            "offBoard": True,
        },
        {
            "type": "wonder",
            "wonderId": "grand_castle",
            "offBoard": True,
        },
    ]
    if is_extended:
        sites.extend(
            [
                {
                    "type": "wonder",
                    "wonderId": "lighthouse",
                    "ref": lighthouse_refs[0],
                    "markerRefs": lighthouse_refs,
                },
                {
                    "type": "wonder",
                    "wonderId": "great_library",
                    "offBoard": True,
                },
            ]
        )

    markers: list[dict[str, Any]] = []
    for ref in brown_refs:
        markers.append(
            {"type": "wonder_block", "ref": ref, "marker": "!", "wonderId": "great_wall"}
        )
    for ref in bridge_refs:
        markers.append(
            {"type": "wonder_block", "ref": ref, "marker": "!", "wonderId": "great_bridge"}
        )
    for ref in lighthouse_refs:
        markers.append(
            {"type": "wonder_block", "ref": ref, "marker": "!", "wonderId": "lighthouse"}
        )
    for ref in blocked_refs:
        markers.append({"type": "wonder_block", "ref": ref, "marker": "x"})

    forbidden_red_set: set[str] = {ref["tileCoord"] for ref in brown_refs}
    for coord, forbidden_tokens in extract_forbidden_numbers_by_coord(
        scenario, coord_by_index, tip_indices
    ).items():
        if any(token in RED_TOKENS for token in forbidden_tokens):
            forbidden_red_set.add(coord)
    forbidden_red_coords = sorted(forbidden_red_set, key=coord_sort_key)

    return sites, markers, forbidden_red_coords


def build_variant_spec(
    official_key: str,
    scenario: dict[str, Any],
    map_info: dict[str, Any],
    board_size: str,
    player_count: int,
) -> dict[str, Any]:
    del board_size, player_count
    map_class_info = map_info[scenario["mapClass"]]
    is_seafarers_map = map_class_info.get("baseClass") == "hexagon-gallery-seafarers"

    # Compute coord_by_index on the FULL layout FIRST so indices 2..N-1 keep exact axial coords,
    # then drop the 2 sea-frame tip cutout hexes ("1" and str(numTiles)).
    full_layout_coords = build_layout_coords(map_info, scenario["mapClass"])
    coord_by_index = build_coord_by_index(full_layout_coords, map_class_info)
    if is_seafarers_map:
        tip_indices = {"1", str(int(map_class_info["numTiles"]))}
        tip_coords = {coord_by_index[idx] for idx in tip_indices}
        layout_coords = [coord for coord in full_layout_coords if coord not in tip_coords]
    else:
        tip_indices = set()
        layout_coords = full_layout_coords

    tiles, variable_pool_groups = build_tile_specs(
        official_key,
        scenario,
        layout_coords,
        coord_by_index,
        tip_indices,
    )

    is_forgotten_tribe = official_key.startswith("the-forgotten-tribe")
    ports = (
        []
        if is_forgotten_tribe
        else build_ports(
            official_key,
            scenario,
            coord_by_index,
            tip_indices,
            layout_coords,
            tiles,
            is_seafarers_map,
        )
    )
    port_distribution = [] if is_forgotten_tribe else build_port_distribution(scenario)

    spec: dict[str, Any] = {
        "layoutCoords": layout_coords,
        "logicalIslandGroups": [],
        "tiles": tiles,
        "ports": ports,
        "portDistribution": port_distribution,
    }

    if variable_pool_groups:
        spec["variablePoolGroups"] = variable_pool_groups

    if is_forgotten_tribe:
        spec["markers"] = build_forgotten_tribe_markers(
            scenario, coord_by_index, tip_indices, is_seafarers_map
        )
        forbidden_by_coord = extract_forbidden_numbers_by_coord(
            scenario, coord_by_index, tip_indices
        )
        if forbidden_by_coord:
            spec["forbiddenNumbersByCoord"] = forbidden_by_coord

    if official_key.startswith("cloth-for-catan"):
        spec["sites"] = build_cloth_sites(
            scenario, coord_by_index, tip_indices, is_seafarers_map
        )

    if official_key.startswith("the-pirate-islands"):
        (
            sites,
            logical_island_groups,
            pirate_fleet_path,
            pirate_safe_hex_coord,
            initial_placements,
        ) = build_pirate_features(
            official_key,
            scenario,
            coord_by_index,
            tip_indices,
            layout_coords,
            tiles,
            is_seafarers_map,
        )
        spec["sites"] = sites
        spec["logicalIslandGroups"] = logical_island_groups
        spec["pirateFleetPath"] = pirate_fleet_path
        if pirate_safe_hex_coord is not None:
            spec["pirateSafeHexCoord"] = pirate_safe_hex_coord
        spec["initialPlacements"] = initial_placements

    if official_key.startswith("the-wonders-of-catan"):
        sites, markers, forbidden_red_coords = build_wonders_features(
            official_key,
            scenario,
            coord_by_index,
            tip_indices,
            layout_coords,
            tiles,
            is_seafarers_map,
        )
        spec["sites"] = sites
        spec["markers"] = markers
        if forbidden_red_coords:
            spec["forbiddenRedNumberCoords"] = forbidden_red_coords

    # Final sanity invariants on every generated spec.
    robber_count = sum(1 for tile in tiles.values() if tile.get("robber") is True)
    if official_key.startswith("the-pirate-islands"):
        if robber_count != 0:
            raise ValueError(f"{official_key} must not place a robber (got {robber_count}).")
    else:
        if robber_count != 1:
            raise ValueError(f"{official_key} must place exactly 1 robber (got {robber_count}).")

    return spec


def generate_specs() -> dict[str, Any]:
    source = GENERATOR_PATH.read_text(encoding="utf-8")
    environment = build_environment(source)
    map_info = environment["mapInfo"]
    scenarios = extract_scenario_info_entries(source, environment, PROJECT_SCENARIO_VARIANTS.keys())

    generated: dict[str, Any] = {}
    for official_key, variants in PROJECT_SCENARIO_VARIANTS.items():
        scenario = scenarios[official_key]
        for scenario_id, board_size, player_counts in variants:
            for player_count in player_counts:
                generated[f"{scenario_id}:{board_size}:{player_count}"] = build_variant_spec(
                    official_key,
                    scenario,
                    map_info,
                    board_size,
                    player_count,
                )
    return generated


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--write",
        action="store_true",
        help=f"Write generated specs directly to {DEFAULT_OUTPUT_PATH}.",
    )
    parser.add_argument("--output", type=Path)
    return parser.parse_args()


def main() -> None:
    arguments = parse_args()
    generated = generate_specs()
    rendered = json.dumps(generated, indent=2, ensure_ascii=False)
    output_path = arguments.output or (DEFAULT_OUTPUT_PATH if arguments.write else None)
    if output_path is not None:
        output_path.write_text(rendered + "\n", encoding="utf-8")
        return
    print(rendered)


if __name__ == "__main__":
    main()
