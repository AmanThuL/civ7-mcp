import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  fenceJson,
  narrateActionResult,
  narrateCities,
  narrateCityGrowth,
  narrateCityProduction,
  narrateDiplomacy,
  narrateMapArea,
  narrateNotifications,
  narrateOverview,
  narratePendingChoices,
  narratePolicies,
  narrateResearch,
  narrateResourcesAndTrade,
  narrateStrategicMap,
  narrateTurnTransition,
  narrateUnits,
  narrateVictory,
} from '../narrate/index';
import { annotatePlaces } from '../spatial/where';
import { GameJsError, TransportError } from '../transport/types';
import { formatDiaryEntries } from './diary';
import type { McpConfig } from './config';
import type { Civ7Service } from './service';

const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const MUTATING: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

const SCREENSHOT: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true,
};

function okText(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

function okJson(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function formatError(err: unknown): CallToolResult {
  let msg = err instanceof Error ? err.message : String(err);
  if (err instanceof TransportError) {
    msg = `[TransportError${err.transport ? `:${err.transport}` : ''}] ${msg}`;
  } else if (err instanceof GameJsError) {
    msg = `[GameJsError:${err.transport}] ${msg}`;
  }
  return { isError: true, content: [{ type: 'text', text: msg }] };
}

async function safeTool(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    return formatError(err);
  }
}

export function createCiv7McpServer(service: Civ7Service, config: McpConfig): McpServer {
  const server = new McpServer({
    name: 'civ7-mcp',
    version: '0.1.0',
  });

  const annotate = (value: unknown) => {
    const snap = service.getLandmarks();
    return snap ? annotatePlaces(value, snap) : value;
  };

  // =========================================================================
  // Read-only tools (always registered)
  // =========================================================================

  server.registerTool(
    'get_connection_status',
    {
      description: 'Read-only. Check connection to Civilization VII (CDP port 9444 or FireTuner TCP port 4318), active turn, player ID, and whether a match is loaded.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okJson(await service.getStatus())),
  );

  server.registerTool(
    'get_game_overview',
    {
      description: 'Read-only. Start here every turn: turn/age/date, empire gold/influence/yields/settlement cap, research & civics, legacy path race, met civilizations, exploration %, and proactive alerts/blockers.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateOverview(await service.getOverview()))),
  );

  server.registerTool(
    'get_notifications',
    {
      description: 'Read-only. List active player notifications, turn-blocking flags, and fog-filtered locations.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateNotifications(await service.callRuntime('read-state', 'notifications')))),
  );

  server.registerTool(
    'get_victory_progress',
    {
      description: 'Read-only. Age progression points, legacy path scores and milestones, and met rivals progress.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateVictory(await service.callRuntime('read-state', 'victoryAndLegacy')))),
  );

  server.registerTool(
    'get_diary',
    {
      description: 'Read-only. Read structured turn-by-turn diary entries recorded by end_turn.',
      inputSchema: {
        last_n: z.number().int().min(1).max(100).optional().describe('Number of recent entries to return (default 5).'),
        turn: z.number().int().optional().describe('Fetch a specific turn.'),
        from_turn: z.number().int().optional().describe('Start turn (inclusive).'),
        to_turn: z.number().int().optional().describe('End turn (inclusive).'),
      },
      annotations: READ_ONLY,
    },
    ({ last_n, turn, from_turn, to_turn }) =>
      safeTool(async () =>
        okText(
          formatDiaryEntries(
            await service.getDiary({ lastN: last_n, turn, fromTurn: from_turn, toTurn: to_turn }),
          ),
        ),
      ),
  );

  server.registerTool(
    'get_units',
    {
      description: 'Read-only. List all own units (grouped into Ready vs Standing/Done with IDs, coordinates, HP, moves, stats, capabilities) and all currently visible foreign units.',
      annotations: READ_ONLY,
    },
    () =>
      safeTool(async () =>
        okText(narrateUnits(await service.callRuntime('read-state', 'units'), service.getLandmarks())),
      ),
  );

  server.registerTool(
    'get_cities',
    {
      description: 'Read-only. List all own cities and towns with yields, growth, unrest, defense HP, build queue, resource slots, buildings, and town upgrade costs.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateCities(await service.callRuntime('read-state', 'cities')))),
  );

  server.registerTool(
    'get_city_production',
    {
      description: 'Read-only. List buildable units/buildings/projects (cost, turns), gold-purchasable items (cost, affordability), and top building placement yields for an own city.',
      inputSchema: {
        city: z.union([z.number().int(), z.string()]).describe('City numeric id or name.'),
        include_placements: z.boolean().optional().describe('Include top yield placement plots (default true).'),
      },
      annotations: READ_ONLY,
    },
    ({ city, include_placements }) =>
      safeTool(async () =>
        okText(
          narrateCityProduction(
            await service.callRuntime('read-state', 'cityProduction', {
              city,
              includePlacements: include_placements ?? true,
            }),
            service.getLandmarks(),
          ),
        ),
      ),
  );

  server.registerTool(
    'get_city_growth_options',
    {
      description: 'Read-only. List expandable rural plots and urban specialist slots when a settlement grows (NEW_POPULATION).',
      inputSchema: {
        city: z.union([z.number().int(), z.string()]).optional().describe('Optional city id or name; omits to inspect all settlements.'),
      },
      annotations: READ_ONLY,
    },
    ({ city }) =>
      safeTool(async () =>
        okText(
          narrateCityGrowth(
            await service.callRuntime('read-state', 'cityGrowth', { city }),
            service.getLandmarks(),
          ),
        ),
      ),
  );

  server.registerTool(
    'get_map_area',
    {
      description: 'Read-only. Inspect fog-filtered revealed plots around (center_x, center_y) with terrain, feature, resource, yields, owner, constructibles, cities, and visible units.',
      inputSchema: {
        center_x: z.number().int().describe('Center plot X coordinate.'),
        center_y: z.number().int().describe('Center plot Y coordinate.'),
        radius: z.number().int().min(1).max(8).optional().describe('Hex radius (1-8, default 3).'),
      },
      annotations: READ_ONLY,
    },
    ({ center_x, center_y, radius }) =>
      safeTool(async () =>
        okText(
          narrateMapArea(
            await service.callRuntime('read-state', 'mapArea', {
              centerX: center_x,
              centerY: center_y,
              radius: radius ?? 3,
            }),
            service.getLandmarks(),
          ),
        ),
      ),
  );

  server.registerTool(
    'get_strategic_map',
    {
      description: 'Read-only. Macro fog-filtered map summary: ASCII overview map, landmass frontier, exploration targets, unowned visible resources, expansion candidates, and military posture.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateStrategicMap(await service.getStrategicMap()))),
  );

  server.registerTool(
    'get_plot',
    {
      description: 'Read-only. Inspect details of one revealed plot (terrain, feature, resource, yields, owner, constructibles, visible units).',
      inputSchema: {
        x: z.number().int(),
        y: z.number().int(),
      },
      annotations: READ_ONLY,
    },
    ({ x, y }) => safeTool(async () => okJson(annotate(await service.callRuntime('queries', 'plot', { x, y })))),
  );

  server.registerTool(
    'get_settle_advisor',
    {
      description: 'Read-only. Query the game AI settle-location ranking and reasons (filtered to revealed plots). Omit x/y to scan from all own founders, settlers, and cities.',
      inputSchema: {
        x: z.number().int().optional(),
        y: z.number().int().optional(),
        count: z.number().int().min(1).max(12).optional(),
      },
      annotations: READ_ONLY,
    },
    ({ x, y, count }) =>
      safeTool(async () => okJson(annotate(await service.callRuntime('queries', 'settle', { x, y, count })))),
  );

  server.registerTool(
    'get_pathing',
    {
      description: 'Read-only. Query reachable tiles this turn (omit x/y) or full path and turns to a revealed destination (x, y) for an own unit.',
      inputSchema: {
        unit: z.number().int().describe('Own unit numeric id.'),
        x: z.number().int().optional().describe('Target X (omit to list all plots reachable this turn).'),
        y: z.number().int().optional().describe('Target Y (omit to list all plots reachable this turn).'),
      },
      annotations: READ_ONLY,
    },
    ({ unit, x, y }) =>
      safeTool(async () => {
        if (x === undefined || y === undefined) {
          return okJson(annotate(await service.callRuntime('queries', 'reachable', { unit })));
        }
        return okJson(annotate(await service.callRuntime('queries', 'path', { unit, x, y })));
      }),
  );

  server.registerTool(
    'simulate_combat',
    {
      description: 'Read-only. Run the game combat preview (strength, modifiers, expected damage) for an own unit attacking a currently visible plot. Requires CDP (port 9444).',
      inputSchema: {
        unit: z.number().int().describe('Own attacker unit id.'),
        x: z.number().int().describe('Target plot X (must be VISIBLE).'),
        y: z.number().int().describe('Target plot Y (must be VISIBLE).'),
      },
      annotations: READ_ONLY,
    },
    ({ unit, x, y }) =>
      safeTool(async () =>
        okJson(annotate(await service.callRuntime('queries', 'combat', { unit, x, y }, true))),
      ),
  );

  server.registerTool(
    'get_advisor_recommendations',
    {
      description: 'Read-only. Read built-in advisor recommendations for tech, civic, and each city production queue.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okJson(await service.callRuntime('queries', 'advisor'))),
  );

  server.registerTool(
    'query_rules_db',
    {
      description: 'Read-only. Execute a single SELECT query against Civ 7 gameplay rules SQLite database (max 200 rows). Unit combat values live in Unit_Stats.',
      inputSchema: {
        sql: z.string().min(6).describe('Single read-only SQL SELECT query.'),
      },
      annotations: READ_ONLY,
    },
    ({ sql }) => safeTool(async () => okJson(await service.callRuntime('queries', 'db', { sql }))),
  );

  server.registerTool(
    'get_tech_civics',
    {
      description: 'Read-only. Current tech & civic, goal targets, available/in-progress nodes with cost/turns/unlocks.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateResearch(await service.callRuntime('read-state', 'research')))),
  );

  server.registerTool(
    'get_policies',
    {
      description: 'Read-only. Current government, policy/tradition/crisis slot counts, active and unlocked cards, swap availability and cost.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narratePolicies(await service.callRuntime('read-state', 'policies')))),
  );

  server.registerTool(
    'get_resources_and_trade',
    {
      description: 'Read-only. Empire owned resources (with resourceIndex), unassigned count, city resource slots, merchants, and possible trade routes.',
      annotations: READ_ONLY,
    },
    () =>
      safeTool(async () =>
        okText(narrateResourcesAndTrade(await service.callRuntime('read-state', 'resourcesAndTrade'))),
      ),
  );

  server.registerTool(
    'get_diplomacy',
    {
      description: 'Read-only. Influence balance, met civilizations (relationships, war/alliance status), active diplomatic events, available diplomatic actions & costs, met independents and city-states.',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okText(narrateDiplomacy(await service.callRuntime('read-state', 'diplomacy')))),
  );

  server.registerTool(
    'get_pending_choices',
    {
      description: 'Read-only. Inspect pending choices blocking or awaiting decisions (narrative, first_meet, celebration, government, pantheon, religion, belief, attribute, city_state_bonus, captured_city, age_transition).',
      inputSchema: {
        kind: z.string().optional().describe('Optional filter to one choice kind.'),
      },
      annotations: READ_ONLY,
    },
    ({ kind }) =>
      safeTool(async () =>
        okText(narratePendingChoices(await service.callRuntime('read-state', 'pendingChoices', { kind }))),
      ),
  );

  server.registerTool(
    'list_saves',
    {
      description: 'Read-only. List local .Civ7Save files in the platform Civilization VII Saves folder (newest first).',
      annotations: READ_ONLY,
    },
    () => safeTool(async () => okJson(await service.listSaves())),
  );

  if (config.enableScreenshot) {
    server.registerTool(
      'capture_screen',
      {
        description: 'Opt-in (CIV7_MCP_ENABLE_SCREENSHOT=1). Captures the entire screen, including other visible apps, and sends the PNG image to the AI client (macOS only).',
        annotations: SCREENSHOT,
      },
      () =>
        safeTool(async () => {
          const shot = await service.captureScreen();
          return { content: [{ type: 'image', data: shot.base64, mimeType: shot.mimeType }] };
        }),
    );
  }

  // =========================================================================
  // Action & lifecycle tools (only registered when NOT in read-only coach mode)
  // =========================================================================
  if (!config.readOnly) {
    server.registerTool(
      'move_unit',
      {
        description: 'Move an own unit to (x, y) using MOVE_TO (never triggers an attack). Use allow_unexplored=true to explore into fog.',
        inputSchema: {
          unit: z.number().int().describe('Own unit numeric id.'),
          x: z.number().int(),
          y: z.number().int(),
          allow_unexplored: z.boolean().optional().describe('Allow moving toward unexplored tiles (default false).'),
        },
        annotations: MUTATING,
      },
      ({ unit, x, y, allow_unexplored }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'move_unit',
              await service.callRuntime('actions-units', 'moveUnit', {
                unit,
                x,
                y,
                allowUnexplored: allow_unexplored ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'attack_target',
      {
        description: 'Attack a currently VISIBLE plot (x, y) with an own unit. Run simulate_combat first when possible.',
        inputSchema: {
          unit: z.number().int().describe('Own attacker unit id.'),
          x: z.number().int(),
          y: z.number().int(),
          attack_type: z.enum(['auto', 'melee', 'ranged', 'air', 'naval']).optional().describe('Attack mode (default auto).'),
        },
        annotations: DESTRUCTIVE,
      },
      ({ unit, x, y, attack_type }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'attack_target',
              await service.callRuntime('actions-units', 'attackTarget', {
                unit,
                x,
                y,
                attackType: attack_type ?? 'auto',
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'unit_action',
      {
        description: 'Execute a unit order/command: found_city, skip, fortify, alert, sleep, heal, wake, automate_explore, search, pillage, coastal_raid, repair, upgrade, disperse_independent, spread_religion, excavate, make_trade_route, pack_army, unpack_army, add_to_army, remove_from_army, or delete (requires confirm=true).',
        inputSchema: {
          unit: z.number().int(),
          action: z.string(),
          target_x: z.number().int().optional(),
          target_y: z.number().int().optional(),
          confirm: z.boolean().optional().describe('Required true for destructive actions like delete.'),
        },
        annotations: DESTRUCTIVE,
      },
      ({ unit, action, target_x, target_y, confirm }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              `unit_action(${action})`,
              await service.callRuntime('actions-units', 'unitOrder', {
                unit,
                action,
                targetX: target_x,
                targetY: target_y,
                confirm: confirm ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'promote_unit',
      {
        description: 'List available commander promotions (omit promotion_type) or apply a promotion.',
        inputSchema: {
          unit: z.number().int(),
          promotion_type: z.string().optional(),
          discipline_type: z.string().optional(),
        },
        annotations: MUTATING,
      },
      ({ unit, promotion_type, discipline_type }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'promote_unit',
              await service.callRuntime('actions-units', 'promoteUnit', {
                unit,
                promotionType: promotion_type,
                disciplineType: discipline_type,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'skip_remaining_units',
      {
        description: 'Skip/hold all own units that are still ready (movement remaining and not already holding/sleeping/fortified).',
        annotations: MUTATING,
      },
      () =>
        safeTool(async () =>
          okText(narrateActionResult('skip_remaining_units', await service.callRuntime('actions-units', 'skipRemainingUnits'))),
        ),
    );

    server.registerTool(
      'set_city_production',
      {
        description: 'Queue a unit, constructible (building/wonder/improvement), or project in an own city. Auto-selects the highest-yield legal placement plot if x/y omitted. Set replace_queue=true to switch immediately.',
        inputSchema: {
          city: z.union([z.number().int(), z.string()]),
          item: z.string().describe('Engine key (e.g. UNIT_WARRIOR, BUILDING_GRANARY) or localized name.'),
          x: z.number().int().optional(),
          y: z.number().int().optional(),
          replace_queue: z.boolean().optional(),
        },
        annotations: MUTATING,
      },
      ({ city, item, x, y, replace_queue }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'set_city_production',
              await service.callRuntime('actions-cities', 'setCityProduction', {
                city,
                item,
                x,
                y,
                replaceQueue: replace_queue ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'purchase_item',
      {
        description: 'Purchase a unit or constructible with Gold in an own settlement. Auto-selects best plot if x/y omitted.',
        inputSchema: {
          city: z.union([z.number().int(), z.string()]),
          item: z.string(),
          x: z.number().int().optional(),
          y: z.number().int().optional(),
        },
        annotations: MUTATING,
      },
      ({ city, item, x, y }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'purchase_item',
              await service.callRuntime('actions-cities', 'purchaseItem', { city, item, x, y }),
            ),
          ),
        ),
    );

    server.registerTool(
      'manage_build_queue',
      {
        description: 'Remove, reorder (move_up / move_down), or clear items in an own city build queue.',
        inputSchema: {
          city: z.union([z.number().int(), z.string()]),
          action: z.enum(['remove', 'move_up', 'move_down', 'clear']),
          index: z.number().int().optional().describe('0-based queue index (required except for clear).'),
        },
        annotations: MUTATING,
      },
      ({ city, action, index }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              `manage_build_queue(${action})`,
              await service.callRuntime('actions-cities', 'manageBuildQueue', { city, action, index }),
            ),
          ),
        ),
    );

    server.registerTool(
      'place_city_population',
      {
        description: 'Resolve city population growth: expand onto a rural tile (specialist=false) or assign a specialist to an urban tile (specialist=true).',
        inputSchema: {
          city: z.union([z.number().int(), z.string()]),
          x: z.number().int(),
          y: z.number().int(),
          specialist: z.boolean().optional(),
        },
        annotations: MUTATING,
      },
      ({ city, x, y, specialist }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'place_city_population',
              await service.callRuntime('actions-cities', 'placeCityPopulation', {
                city,
                x,
                y,
                specialist: specialist ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'set_town_focus',
      {
        description: 'Set a town focus (GROWTH or project key/name) or pass focus="confirm" to acknowledge a town focus prompt.',
        inputSchema: {
          city: z.union([z.number().int(), z.string()]),
          focus: z.string(),
        },
        annotations: MUTATING,
      },
      ({ city, focus }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'set_town_focus',
              await service.callRuntime('actions-cities', 'setTownFocus', { city, focus }),
            ),
          ),
        ),
    );

    server.registerTool(
      'upgrade_town_to_city',
      {
        description: 'Spend Gold to upgrade an own town into a full city.',
        inputSchema: {
          city: z.union([z.number().int(), z.string()]),
        },
        annotations: MUTATING,
      },
      ({ city }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'upgrade_town_to_city',
              await service.callRuntime('actions-cities', 'upgradeTownToCity', { city }),
            ),
          ),
        ),
    );

    server.registerTool(
      'set_research',
      {
        description: 'Set the active technology or civic (or tree goal target when as_goal=true).',
        inputSchema: {
          node: z.string().describe('Node key (e.g. NODE_TECH_AQ_POTTERY) or localized name.'),
          category: z.enum(['tech', 'civic']).optional().describe('Default tech.'),
          as_goal: z.boolean().optional().describe('Set as long-term tree target instead of immediate choice.'),
        },
        annotations: MUTATING,
      },
      ({ node, category, as_goal }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'set_research',
              await service.callRuntime('actions-empire', 'setResearch', {
                node,
                category: category ?? 'tech',
                asGoal: as_goal ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'set_policies',
      {
        description: 'Change government and/or policy/tradition cards (deactivates first, then activates, then confirms CONSIDER_ASSIGN_TRADITIONS). Call with empty lists to acknowledge a traditions blocker.',
        inputSchema: {
          activate: z.array(z.string()).optional(),
          deactivate: z.array(z.string()).optional(),
          government: z.string().optional(),
        },
        annotations: MUTATING,
      },
      ({ activate, deactivate, government }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'set_policies',
              await service.callRuntime('actions-empire', 'setPolicies', {
                activate: activate ?? [],
                deactivate: deactivate ?? [],
                government,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'manage_resources',
      {
        description: 'Assign/unassign/clear empire resources in settlement slots, or confirm resource prompt.',
        inputSchema: {
          action: z.enum(['assign', 'unassign', 'clear_city', 'confirm']),
          city: z.union([z.number().int(), z.string()]).optional(),
          resource_index: z.number().int().optional().describe('resourceIndex from get_resources_and_trade.'),
          is_off_map: z.boolean().optional(),
        },
        annotations: MUTATING,
      },
      ({ action, city, resource_index, is_off_map }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              `manage_resources(${action})`,
              await service.callRuntime('actions-empire', 'manageResources', {
                action,
                city,
                resourceIndex: resource_index,
                isOffMap: is_off_map ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'diplomatic_action',
      {
        description: 'Perform diplomacy: respond_first_meet (sub_action: friendly|neutral|unfriendly), respond_proposal (accept|reject), start_action (actionTypeName), support_action (secondary_target_id=eventId), cancel_alliance (confirm=true), propose_peace, accept_peace, reject_peace.',
        inputSchema: {
          action: z.enum([
            'respond_first_meet',
            'respond_proposal',
            'start_action',
            'support_action',
            'cancel_alliance',
            'propose_peace',
            'accept_peace',
            'reject_peace',
          ]),
          target_player_id: z.number().int().optional(),
          sub_action: z.string().optional(),
          secondary_target_id: z.number().int().optional(),
          confirm: z.boolean().optional().describe('Required true for war declaration or cancelling an alliance.'),
        },
        annotations: DESTRUCTIVE,
      },
      ({ action, target_player_id, sub_action, secondary_target_id, confirm }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              `diplomatic_action(${action})`,
              await service.callRuntime('actions-empire', 'diplomaticAction', {
                action,
                targetPlayerId: target_player_id,
                subAction: sub_action,
                secondaryTargetId: secondary_target_id,
                confirm: confirm ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'resolve_choice',
      {
        description: 'Resolve a pending choice from get_pending_choices: narrative, celebration, government, pantheon, religion, belief, attribute, city_state_bonus, captured_city, age_civ, age_finish, legacy_card, legacy_finish.',
        inputSchema: {
          kind: z.string(),
          option: z.string().optional(),
          city: z.union([z.number().int(), z.string()]).optional().describe('Used for captured_city keep/raze/liberate.'),
          confirm: z.boolean().optional().describe('Required true for destructive choices (raze/liberate).'),
        },
        annotations: DESTRUCTIVE,
      },
      ({ kind, option, city, confirm }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              `resolve_choice(${kind})`,
              await service.callRuntime('actions-empire', 'resolveChoice', {
                kind,
                option,
                city,
                confirm: confirm ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'dismiss_popups',
      {
        description: 'Safely close lingering overlays (tech/civic complete banner, civilopedia, great works, advisor callouts) without discarding active narrative choices unless force=true.',
        inputSchema: {
          force: z.boolean().optional(),
        },
        annotations: MUTATING,
      },
      ({ force }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'dismiss_popups',
              await service.callRuntime('actions-empire', 'dismissPopups', { force: force ?? false }),
            ),
          ),
        ),
    );

    server.registerTool(
      'end_turn',
      {
        description: 'End the current turn, wait for the next turn, record optional reflections into the turn diary, and return a before/after diff summary. Returns blockers cleanly if any remain.',
        inputSchema: {
          tactical: z.string().optional(),
          strategic: z.string().optional(),
          planning: z.string().optional(),
          hypothesis: z.string().optional(),
        },
        annotations: MUTATING,
      },
      ({ tactical, strategic, planning, hypothesis }) =>
        safeTool(async () => {
          const res = await service.endTurn({ tactical, strategic, planning, hypothesis });
          if (res.ended && res.after) {
            return okText(narrateTurnTransition(res.before, res.after));
          }
          return okText(
            `TURN NOT ENDED${res.interrupted ? ' (interrupted by screen/event)' : res.timedOut ? ' (timed out waiting for next turn)' : ' (blockers remain)'}\n` +
            fenceJson({ blockers: res.blockers ?? [] }),
          );
        }),
    );

    server.registerTool(
      'save_game',
      {
        description: 'Save the current Civ 7 match via Network.saveGame. Overwriting a named save (overwrite=true with quick=false) discards the existing save and requires confirm=true.',
        inputSchema: {
          name: z.string().optional().describe('Custom save name (sanitized to [a-zA-Z0-9_-]).'),
          quick: z.boolean().optional().describe('Use quicksave slot (default false).'),
          overwrite: z.boolean().optional(),
          confirm: z.boolean().optional().describe('Required true when overwrite=true on a named save.'),
        },
        annotations: DESTRUCTIVE,
      },
      ({ name, quick, overwrite, confirm }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'save_game',
              await service.callRuntime('actions-empire', 'saveGame', {
                name,
                quick: quick ?? false,
                overwrite: overwrite ?? false,
                confirm: confirm ?? false,
              }),
            ),
          ),
        ),
    );

    server.registerTool(
      'load_game',
      {
        description: 'Load a local save via Network.loadGame. Destructive (discards unsaved progress): requires confirm=true.',
        inputSchema: {
          file_name: z.string(),
          confirm: z.boolean().optional(),
        },
        annotations: DESTRUCTIVE,
      },
      ({ file_name, confirm }) =>
        safeTool(async () =>
          okText(
            narrateActionResult(
              'load_game',
              await service.callRuntime('actions-empire', 'loadGame', {
                fileName: file_name,
                confirm: confirm ?? false,
              }),
            ),
          ),
        ),
    );

    if (config.enableRawJs) {
      server.registerTool(
        'run_js',
        {
          description: 'DEBUG ESCAPE HATCH (enabled only when CIV7_MCP_ENABLE_RAW_JS=1). Evaluate arbitrary JS inside the Civ 7 UI runtime.',
          inputSchema: {
            code: z.string().min(1),
          },
          annotations: DESTRUCTIVE,
        },
        ({ code }) => safeTool(async () => okJson(await service.runRawJs(code))),
      );
    }
  }

  return server;
}
