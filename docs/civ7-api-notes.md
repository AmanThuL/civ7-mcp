# Civilization VII 1.5.x Runtime API Notes

Verified against Sid Meier's Civilization VII `1.5.1` (macOS, Steam build `26660673`).

## Transports

| Transport | Port | `AppOptions.txt` | Async Promises | Achievements | Notes |
|---|---:|---|---|---|---|
| **CDP (Cohtml UI Debugger)** | `9444` | `UIDebugger 1` (often enabled by default on 1.5.1 even when commented out) | Yes (`simulate_combat`) | Preserved | Binds `*:9444`; block inbound LAN traffic with your OS firewall. |
| **FireTuner TCP** | `4318` | `EnableTuner 1` | No | Disabled | Binary frame: `[u32 LE byteLen][u32 LE msgType=3]["CMD:65535:<js>\0"]`. Uses `__C7R<id>__` / `__C7E<id>__` / `__C7A<id>__` response markers. |

Both transports execute inside the same Cohtml UI JavaScript context.

## Data Shapes & Fog-of-War Rules

- **`GameInfo.*` tables are NOT arrays.** They do not expose `.map()`; iterate via `forEach`, `filter`, `find`, or `lookup` (`$index`, `$hash`, or key string).
- **`Database.query('gameplay', sql)`** returns `null` on SQL error. Unit combat values live in `Unit_Stats`, not `Units`.
- **`MapCities.getCity(x, y)`** returns the city for every urban tile it owns — deduplicate foreign cities by city center.
- **`Game.Notifications.find(id).Location`** is `(-9999, -9999)` when a notification has no map location.
- **`unit.activityType`**: standing/automated units report `SENTRY`, `OPERATION`, or `HOLD` (`75236491`) even while `movementMovesRemaining > 0`.
- **`Game.Diplomacy.getPlayerEvents(meId)`**: event ID field is `uniqueID` (not `id`).
- **`me.Trade.projectPossibleTradeRoutes()`**: uses `targetCityId`, `status` (array), `importPayloads`, and `exportYields`.
- **`Game.AgeProgressManager.canTransitionToNextAge(meId)`**: can return `true` mid-age; gate with `isAgeOver` before surfacing an age-transition alert.
- **`DiplomacyPlayerFirstMeets`** uses Firaxis's enum spelling `PLAYER_REALATIONSHIP_FIRSTMEET_*`.
- **`me.LegacyPaths.getScore(type)`** caveat: observed returning `0` across Antiquity paths on one live 1.5.1 mid-age save — treat milestone counts and live UI cross-checks carefully.

## Cohtml Native Arity Pitfalls (SIGSEGV Warning)

Calling Cohtml C++ bindings with missing arguments segfaults the game process (`libcohtml` `ViewBinder::EndReturnValue()`) instead of throwing a catchable JS `TypeError`. Verified signatures:

- `player.Stats.getNumWonders(originalConstructor, currentAgeOnly)` — call as `getNumWonders(false, false)`.
- `Game.AgeProgressManager.canTransitionToNextAge(playerId)` — pass `meId`, and gate with `isAgeOver`.
- `player.Diplomacy.canMakePeaceWith(otherPlayerId, includeDebug)` — call as `canMakePeaceWith(id, false)`.
- `unit.Experience.getLevel` — **getter property**, not a function call.
- `Game.CityCommands.canStart(cityId, CityCommandTypes.DESTROY, { Directive }, false)` — `Directive`: `0=LIBERATE_FOUNDER`, `1=LIBERATE_PREVIOUS_OWNER`, `2=KEEP`, `3=RAZE`, `4=LIBERATE_CITY_STATE`.
- `PlayerOperationTypes.BUY_ATTRIBUTE_TREE_NODE` — `{ ProgressionTreeNodeType: nodeRow.$index }` from `ProgressionTreeNodes`.
- `PlayerOperationTypes.FOUND_PANTHEON` — filter `BeliefClassType === 'BELIEF_CLASS_PANTHEON'`, pass `{ BeliefType: row.$hash }`.

## Verified Operation / Command Shapes

- **Async execution**: all `sendRequest` calls apply asynchronously (~150–400 ms on the next engine tick). Re-read game state to confirm mutations.
- **Move / attack**: `UnitOperationTypes.MOVE_TO` `{ X, Y, Modifiers: 0 }` (`MOVE_IGNORE_UNEXPLORED_DESTINATION` for fog exploration; `ATTACK` fallback `16` for melee); ranged uses `UnitOperationTypes.RANGE_ATTACK` `{ X, Y }`.
- **Unit commands**: `PROMOTE` `{ PromotionType: hash, PromotionDisciplineType: hash }`; `MAKE_TRADE_ROUTE` `{ X, Y }`.
- **Build queue**: `CityOperationTypes.BUILD` appends by default; remove via `{ InsertMode: RemoveAt, QueueLocation: i }`; reorder via `{ InsertMode: Swap, QueueSourceLocation, QueueDestinationLocation }`.
- **Population growth**: rural expansion `CityCommandTypes.EXPAND` `{ X, Y }`; specialist `PlayerOperationTypes.ASSIGN_WORKER` `{ Location: plotIndex, Amount: 1 }`.
- **Town focus**: `CityCommandTypes.CHANGE_GROWTH_MODE` `{ GrowthType, ProjectType, City: cityId.id }`; acknowledge prompt with `CONSIDER_TOWN_PROJECT` `{}`.
- **Resources**: `PlayerOperationTypes.ASSIGN_RESOURCE` `{ Location, City: cityId.id, Flags: isOffMap, ID: isOffMap ? resourceValue : -1 }` (add `Action: Deactivate` to unassign, `ResourceType: NO_RESOURCE, Action: Clear` to clear city).
- **Dismiss advisor warning**: `PlayerOperationTypes.VIEWED_ADVISOR_WARNING` `{ Target: notificationId }` clears the blocker even without an open callout DOM node.
- **Diplomacy peace & saves**: `Game.DiplomacyDeals.clearWorkingDeal` / `addItemToWorkingDeal` / `sendWorkingDeal(workingDealId, PROPOSED|ACCEPTED|REJECTED)`; `Network.saveGame` / `Network.loadGame`.

## Hex Grid Geometry

Pointy-top hexes, `y` increases northward, odd rows shift half a hex east, and the map wraps east–west (`getPlotDistance` wraps across the seam). Implemented and tested in `src/spatial/where.ts`.
