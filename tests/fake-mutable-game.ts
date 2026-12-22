// Stateful fake Civ VII 1.5.1 UI runtime for testing action handlers and MCP end-to-end loops.
// Mirrors verified Civ 7 1.5.1 parameter shapes (including RemoveAt/Swap, HOLD activity, typo REALATIONSHIP).
import { REVEALED } from './fake-game';

type Loc = { x: number; y: number };
const W = 6;
const H = 4;

class Table {
  rows: any[];
  constructor(rows: Record<string, any>[]) {
    this.rows = rows.map((r, i) => ({ ...r, $index: i, $hash: 1000 + i }));
  }
  get length() { return this.rows.length; }
  at(i: number) { return this.rows[i]; }
  lookup(k: any) { return this.rows.find(r => r.$index === k || r.$hash === k || Object.values(r).includes(k)) ?? null; }
  forEach(fn: (r: any, i: number) => void) { this.rows.forEach(fn); }
  filter(fn: (r: any) => boolean) { return this.rows.filter(fn); }
  find(fn: (r: any) => boolean) { return this.rows.find(fn); }
  [Symbol.iterator]() { return this.rows[Symbol.iterator](); }
}

export function createMutableFakeGame() {
  let turn = 10;
  let gold = 200;
  let influence = 60;
  let currentTechHash = 1000;
  let currentCivicHash = 1001;
  let techTargetHash = -1;
  let civicTargetHash = -1;
  let activeTraditions: number[] = [1000];
  let currentGovIdx = 0;
  let savedFiles: any[] = [];
  let loadedFiles: any[] = [];
  let combatListeners = new Set<(r: any) => void>();
  let opsLog: Array<{ scope: string; op: unknown; args: any }> = [];

  const GameInfo: any = {
    Yields: new Table([{ YieldType: 'YIELD_FOOD' }, { YieldType: 'YIELD_PRODUCTION' }, { YieldType: 'YIELD_GOLD' }, { YieldType: 'YIELD_DIPLOMACY' }]),
    Terrains: new Table([{ TerrainType: 'TERRAIN_GRASS' }, { TerrainType: 'TERRAIN_OCEAN' }]),
    Features: new Table([{ FeatureType: 'FEATURE_FOREST' }]),
    Resources: new Table([{ ResourceType: 'RESOURCE_HORSES', ResourceClassType: 'RESOURCECLASS_EMPIRE', Name: 'Horses' }, { ResourceType: 'RESOURCE_SALT', ResourceClassType: 'RESOURCECLASS_CITY', Name: 'Salt' }]),
    Units: new Table([
      { UnitType: 'UNIT_WARRIOR', Name: 'Warrior' },
      { UnitType: 'UNIT_FOUNDER', Name: 'Founder' },
      { UnitType: 'UNIT_ARCHER', Name: 'Archer' },
      { UnitType: 'UNIT_MERCHANT', Name: 'Merchant', MakeTradeRoute: true },
    ]),
    Unit_Stats: new Table([
      { UnitType: 'UNIT_WARRIOR', Combat: 20, RangedCombat: 0, Range: 0 },
      { UnitType: 'UNIT_ARCHER', Combat: 10, RangedCombat: 20, Range: 2 },
    ]),
    Constructibles: new Table([
      { ConstructibleType: 'BUILDING_GRANARY', Name: 'Granary' },
      { ConstructibleType: 'BUILDING_MONUMENT', Name: 'Monument' },
      { ConstructibleType: 'BUILDING_PALACE', Name: 'Palace' },
    ]),
    Projects: new Table([{ ProjectType: 'PROJECT_TOWN_FISHING', Name: 'Fishing Town' }]),
    ProgressionTreeNodes: new Table([
      { ProgressionTreeNodeType: 'NODE_TECH_AQ_POTTERY', Name: 'Pottery' },
      { ProgressionTreeNodeType: 'NODE_CIVIC_AQ_MAIN_CHIEFDOM', Name: 'Chiefdom' },
      { ProgressionTreeNodeType: 'NODE_TECH_AQ_SAILING', Name: 'Sailing' },
    ]),
    Ages: new Table([{ AgeType: 'AGE_ANTIQUITY', Name: 'Antiquity' }]),
    Governments: new Table([{ GovernmentType: 'GOVERNMENT_DESPOTISM', Name: 'Despotism' }, { GovernmentType: 'GOVERNMENT_OLIGARCHY', Name: 'Oligarchy' }]),
    Leaders: new Table([{ LeaderType: 'LEADER_ALPHA', Name: 'Leader Alpha' }, { LeaderType: 'LEADER_BETA', Name: 'Leader Beta' }]),
    Civilizations: new Table([{ CivilizationType: 'CIVILIZATION_ROMA', Name: 'Roma' }]),
    Difficulties: new Table([{ DifficultyType: 'DIFFICULTY_IMMORTAL', Name: 'Immortal' }]),
    GameSpeeds: new Table([{ GameSpeedType: 'GAMESPEED_QUICK', Name: 'Quick' }]),
    Traditions: new Table([
      { TraditionType: 'TRADITION_TOOL_MAKING', Name: 'Tool Making', Description: '+2 Prod' },
      { TraditionType: 'TRADITION_CHARISMATIC_LEADER', Name: 'Charismatic', Description: '+2 Inf' },
    ]),
    LegacyPaths: new Table([{ LegacyPathType: 'LEGACY_PATH_ANTIQUITY_SCIENCE', Age: 'AGE_ANTIQUITY', Name: 'Great Library' }]),
    AgeProgressionMilestones: new Table([{ LegacyPathType: 'LEGACY_PATH_ANTIQUITY_SCIENCE', RequiredPathPoints: 3 }]),
    GoldenAges: new Table([{ GoldenAgeType: 'GOLDEN_AGE_SCIENCE', Name: 'Scientific Celebration' }]),
    Beliefs: new Table([{ BeliefType: 'BELIEF_GOD_OF_THE_SEA', Name: 'God of the Sea' }]),
    Notifications: new Table([{ NotificationType: 'NOTIFICATION_PLAYER_MET' }]),
    UnitPromotions: new Table([{ UnitPromotionType: 'PROMOTION_ASSAULT', UnitPromotionDisciplineType: 'DISCIPLINE_ASSAULT', Name: 'Assault' }]),
  };

  const idx = (x: number, y: number) => y * W + x;
  const units: Record<number, any> = {
    1: { id: { owner: 0, id: 1, type: 26 }, owner: 0, type: 1000, location: { x: 1, y: 1 }, activityType: null,
      Health: { damage: 0, maxDamage: 100 }, Movement: { movementMovesRemaining: 2, formationMaxMoves: 2 } },
    2: { id: { owner: 0, id: 2, type: 26 }, owner: 0, type: 1002, location: { x: 1, y: 2 }, activityType: null,
      Health: { damage: 0, maxDamage: 100 }, Movement: { movementMovesRemaining: 2, formationMaxMoves: 2 } },
    3: { id: { owner: 1, id: 3, type: 26 }, owner: 1, type: 1000, location: { x: 2, y: 2 }, activityType: null,
      Health: { damage: 0, maxDamage: 100 }, Movement: { movementMovesRemaining: 2, formationMaxMoves: 2 } },
  };
  let nextUnitId = 10;

  const queue: any[] = [];
  const city: any = {
    id: { owner: 0, id: 100, type: 1 }, owner: 0, name: 'Roma', location: { x: 0, y: 1 }, population: 4, isTown: false, isCapital: true,
    Yields: {
      getNetYield: (i: number) => [6, 5, 4, 2][i] ?? 0,
      calculateAllBuildingsPlacements: () => ({
        buildings: [{
          constructibleType: 1000,
          placements: [{ plotID: idx(1, 0), yieldChanges: [1, 0, 0, 0] }, { plotID: idx(2, 0), yieldChanges: [2, 2, 0, 0] }],
        }],
      }),
    },
    Growth: { currentFood: 10, turnsUntilGrowth: 2, getNextGrowthFoodThreshold: () => ({ value: 25 }) },
    Happiness: { hasUnrest: false, turnsOfUnrest: 0 },
    BuildQueue: {
      getQueue: () => queue,
      get isEmpty() { return queue.length === 0; },
      getTurnsLeft: () => 3,
      getPercentComplete: () => 0,
    },
    Production: { getConstructibleProductionCost: () => 60, getUnitProductionCost: () => 30, getProjectProductionCost: () => 40 },
    Gold: { getUnitPurchaseCost: () => 80, getBuildingPurchaseCost: () => 120, getTownUpgradeCost: () => 150 },
    Constructibles: { getIds: () => [] },
    Resources: { getAssignedResourcesCap: () => 2, getAssignedResources: () => [] },
    Workers: { getNumWorkers: () => 0, getCityWorkerCap: () => 2, GetAllPlacementInfo: () => [] },
  };

  const town: any = {
    ...city,
    id: { owner: 0, id: 101, type: 1 }, name: 'Ostia', location: { x: 0, y: 2 }, population: 2, isTown: true, isCapital: false,
    BuildQueue: { getQueue: () => [], isEmpty: true, getTurnsLeft: () => 0, getPercentComplete: () => 0 },
  };

  const myCities = [city, town];
  const players: Record<number, any> = {
    0: {
      id: 0, isHuman: true, isMajor: true, leaderType: 1000, civilizationType: 1000, name: 'Leader Alpha',
      Treasury: { get goldBalance() { return gold; } },
      DiplomacyTreasury: { get diplomacyBalance() { return influence; } },
      Stats: {
        getNetYield: (i: number) => [10, 8, 12, 4][i] ?? 0,
        numSettlements: 2,
        settlementCap: 3,
        getNumWonders: (...args: any[]) => {
          if (args.length < 2) throw new Error('Cohtml arity error: Stats.getNumWonders expects 2 args');
          return 0;
        },
      },
      Techs: { getResearching: () => ({ type: currentTechHash, progress: 10 }), getTurnsLeft: () => 2, getNodeCost: () => 40, getTreeType: () => 'tech', getTargetNode: () => techTargetHash, getTurnsForNode: () => 4 },
      Culture: { getResearching: () => ({ type: currentCivicHash, progress: 15 }), getTurnsLeft: () => 3, getNodeCost: () => 50, getActiveTree: () => 'civic', getTargetNode: () => civicTargetHash, getTurnsForNode: () => 3, getGovernmentType: () => GameInfo.Governments.at(currentGovIdx).$hash, getNumCultureSlots: () => 2, getActiveTraditions: () => activeTraditions, getUnlockedTraditions: () => [1000, 1001], canSwapCultureSlot: () => true },
      LegacyPaths: { getScore: () => 1 },
      Resources: { getCountResourcesToAssign: () => 1, getResources: () => [{ uniqueResource: { resource: 1001 }, value: idx(1, 0), isOffMap: false }] },
      Identity: { getWildcardPoints: () => 0 },
      Happiness: { isInGoldenAge: () => false, getGoldenAgeTurnsLeft: () => 0, nextGoldenAgeThreshold: 100, getTraditionSlotSwapCost: () => 0 },
      Cities: { getCities: () => myCities },
      Units: { getUnitIds: () => Object.values(units).filter(u => u.owner === 0).map(u => u.id) },
      Diplomacy: {
        hasMet: (p: number) => p === 1,
        isAtWarWith: () => false,
        hasAllied: () => false,
        getRelationshipEnum: () => 5,
        getRelationshipLevel: () => 0,
        canDeclareWarOn: () => ({ Success: true, FailureReasons: [] }),
        canMakePeaceWith: (...args: any[]) => {
          if (args.length < 2) throw new Error('Cohtml arity error: Diplomacy.canMakePeaceWith expects 2 args');
          return { Success: false, FailureReasons: [] };
        },
      },
      Trade: { projectPossibleTradeRoutes: () => [] },
      Stories: { getFirstPendingMetId: () => 777, getFirstPendingDiscoveryLastMetID: () => null },
      AI: { getBestSettleLocationsForSettler: () => [{ location: { x: 2, y: 0 }, factors: [{ positive: true, description: 'Coast' }] }] },
    },
    1: { id: 1, isMajor: true, leaderType: 1001, civilizationType: 1000, name: 'Leader Beta', LegacyPaths: { getScore: () => 1 } },
  };

  const UnitOperationTypes = { MOVE_TO: 'MOVE_TO', RANGE_ATTACK: 'RANGE_ATTACK', SKIP_TURN: 'SKIP_TURN', FOUND_CITY: 'FOUND_CITY' };
  const UnitCommandTypes = { DELETE: 'DELETE', PROMOTE: 'PROMOTE', MAKE_TRADE_ROUTE: 'MAKE_TRADE_ROUTE' };
  const CityOperationTypes = { BUILD: 'BUILD', CONSIDER_TOWN_PROJECT: 'CONSIDER_TOWN_PROJECT' };
  const CityCommandTypes = { PURCHASE: 'PURCHASE', EXPAND: 'EXPAND', CHANGE_GROWTH_MODE: 'CHANGE_GROWTH_MODE', DESTROY: 'DESTROY' };
  const PlayerOperationTypes = {
    SET_TECH_TREE_NODE: 'SET_TECH_TREE_NODE',
    SET_CULTURE_TREE_NODE: 'SET_CULTURE_TREE_NODE',
    SET_TECH_TREE_TARGET_NODE: 'SET_TECH_TREE_TARGET_NODE',
    SET_CULTURE_TREE_TARGET_NODE: 'SET_CULTURE_TREE_TARGET_NODE',
    CHANGE_TRADITION: 'CHANGE_TRADITION',
    CONSIDER_ASSIGN_TRADITIONS: 'CONSIDER_ASSIGN_TRADITIONS',
    CHANGE_GOVERNMENT: 'CHANGE_GOVERNMENT',
    ASSIGN_RESOURCE: 'ASSIGN_RESOURCE',
    CONSIDER_ASSIGN_RESOURCE: 'CONSIDER_ASSIGN_RESOURCE',
    ASSIGN_WORKER: 'ASSIGN_WORKER',
    RESPOND_DIPLOMATIC_FIRST_MEET: 'RESPOND_DIPLOMATIC_FIRST_MEET',
    RESPOND_DIPLOMATIC_ACTION: 'RESPOND_DIPLOMATIC_ACTION',
    CANCEL_ALLIANCE: 'CANCEL_ALLIANCE',
    CHOOSE_NARRATIVE_STORY_DIRECTION: 'CHOOSE_NARRATIVE_STORY_DIRECTION',
    CHOOSE_GOLDEN_AGE: 'CHOOSE_GOLDEN_AGE',
    FOUND_PANTHEON: 'FOUND_PANTHEON',
    SET_AGE_TRANSITION_DATA: 'SET_AGE_TRANSITION_DATA',
  };

  const narrativeChoices = [{ getAttribute: (k: string) => (k === 'small-narrative-choice-key' ? 'REWARD_GOLD' : k === 'main-text' ? 'Take gold' : '50 Gold'), textContent: 'Take gold' }];

  const g: any = {
    setTimeout,
    clearTimeout,
    opsLog,
    savedFiles,
    loadedFiles,
    GameContext: {
      localPlayerID: 0,
      sendTurnComplete: () => {
        opsLog.push({ scope: 'GameContext', op: 'sendTurnComplete', args: {} });
        turn += 1;
        gold += 12;
        influence += 4;
        for (const u of Object.values(units)) {
          if (u.owner === 0) {
            u.Movement.movementMovesRemaining = 2;
            u.activityType = null;
          }
        }
        // Complete first queued item on turn advance for rich diff testing
        if (queue.length > 0) queue.shift();
      },
    },
    Game: {
      turn,
      age: 1000,
      getTurnDate: () => `Turn ${turn}`,
      AgeProgressManager: {
        getCurrentAgeProgressionPoints: () => 20,
        getMaxAgeProgressionPoints: () => 100,
        isFinalAge: false,
        canTransitionToNextAge: (...args: any[]) => {
          if (args.length < 1) throw new Error('Cohtml arity error: AgeProgressManager.canTransitionToNextAge expects 1 arg');
          return false;
        },
      },
      ProgressionTrees: {
        getTree: (_p: number, type: string) => ({
          nodes: type === 'tech'
            ? [{ nodeType: 1000, state: 3, progress: 10 }, { nodeType: 1002, state: 2, progress: 0 }]
            : [{ nodeType: 1001, state: 3, progress: 15 }],
        }),
      },
      Notifications: {
        getEndTurnBlockingType: () => 0,
        findEndTurnBlocking: () => null,
        getIdsForPlayer: () => [],
        getBlocksTurnAdvancement: () => false,
        getType: () => 0,
        getMessage: () => '',
        getSummary: () => '',
        find: () => null,
      },
      Diplomacy: {
        getPlayerEvents: () => [],
        getProjectDataForUI: () => [
          { actionTypeName: 'DIPLOMACY_ACTION_DECLARE_WAR', actionDisplayName: 'Declare War', actionGroup: 1, operationType: 'DECLARE_WAR', actionType: 99, targetList1: [{ targetID: 1, costYieldD: 0 }] },
        ],
      },
      DiplomacyDeals: {
        getDealIds: () => [],
        clearWorkingDeal: (id: any) => opsLog.push({ scope: 'DiplomacyDeals', op: 'clear', args: id }),
        addItemToWorkingDeal: (id: any, item: any) => opsLog.push({ scope: 'DiplomacyDeals', op: 'add', args: { id, item } }),
        sendWorkingDeal: (id: any, action: any) => opsLog.push({ scope: 'DiplomacyDeals', op: 'send', args: { id, action } }),
      },
      IndependentPowers: { getIndependentPlayerIDAt: () => -1 },
      UnitOperations: {
        canStart: (cid: any, op: any, args: any) => {
          const u = units[cid.id];
          if (!u) return { Success: false, FailureReasons: ['Unit missing'] };
          if (op === UnitOperationTypes.MOVE_TO && args.X === 99) return { Success: false, FailureReasons: ['Out of range'] };
          return { Success: true };
        },
        sendRequest: (cid: any, op: any, args: any) => {
          opsLog.push({ scope: 'UnitOperations', op, args: { unit: cid.id, ...args } });
          const u = units[cid.id];
          if (op === UnitOperationTypes.MOVE_TO && args.Modifiers === 16) {
            const target = Object.values(units).find(t => t.location.x === args.X && t.location.y === args.Y);
            if (target) target.Health.damage += 30;
            u.Movement.movementMovesRemaining = 0;
          } else if (op === UnitOperationTypes.MOVE_TO) {
            u.location = { x: args.X, y: args.Y };
            u.Movement.movementMovesRemaining = Math.max(0, u.Movement.movementMovesRemaining - 1);
          } else if (op === UnitOperationTypes.RANGE_ATTACK) {
            const target = Object.values(units).find(t => t.location.x === args.X && t.location.y === args.Y);
            if (target) target.Health.damage += 25;
            u.Movement.movementMovesRemaining = 0;
          } else if (op === UnitOperationTypes.SKIP_TURN) {
            u.activityType = 75236491; // Civ 7 HOLD quirk: keeps movesRemaining > 0!
          }
          return true;
        },
      },
      UnitCommands: {
        canStart: (_cid: any, _cmd: any, _args: any) => ({ Success: true }),
        sendRequest: (cid: any, cmd: any, args: any) => {
          opsLog.push({ scope: 'UnitCommands', op: cmd, args: { unit: cid.id, ...args } });
          if (cmd === UnitCommandTypes.DELETE) delete units[cid.id];
          return true;
        },
      },
      CityOperations: {
        canStartQuery: (_cid: any, _op: any, q: string) =>
          q === 'C' ? [{ index: 0, result: { Success: true } }] : q === 'U' ? [{ index: 0, result: { Success: true } }] : [],
        canStart: () => ({ Success: true }),
        sendRequest: (cid: any, op: any, args: any) => {
          opsLog.push({ scope: 'CityOperations', op, args: { city: cid.id, ...args } });
          if (op === CityOperationTypes.BUILD) {
            if (args.InsertMode === 'RemoveAt') {
              queue.splice(args.QueueLocation, 1);
            } else if (args.InsertMode === 'Swap') {
              const tmp = queue[args.QueueSourceLocation];
              queue[args.QueueSourceLocation] = queue[args.QueueDestinationLocation];
              queue[args.QueueDestinationLocation] = tmp;
            } else if (args.ConstructibleType !== undefined) {
              queue.push({ type: queue.length, constructibleType: args.ConstructibleType, unitType: -1 });
            } else if (args.UnitType !== undefined) {
              queue.push({ type: queue.length, constructibleType: -1, unitType: args.UnitType });
            }
          }
          return true;
        },
      },
      CityCommands: {
        canStartQuery: (_cid: any, _op: any, q: string) =>
          q === 'U' ? [{ index: 0, result: { Success: true, Cost: 80 } }] : [],
        canStart: (_cid: any, cmd: any, args: any) => {
          if (cmd === CityCommandTypes.PURCHASE && args.Directive === 'ORDER_TOWN_UPGRADE' && gold < 150) {
            return { Success: false, Cost: 150, FailureReasons: ['Not enough gold'] };
          }
          return { Success: true, Cost: args.UnitType !== undefined ? 80 : 120 };
        },
        sendRequest: (cid: any, cmd: any, args: any) => {
          opsLog.push({ scope: 'CityCommands', op: cmd, args: { city: cid.id, ...args } });
          if (cmd === CityCommandTypes.PURCHASE) {
            if (args.Directive === 'ORDER_TOWN_UPGRADE') {
              gold -= 150;
              town.isTown = false;
            } else if (args.UnitType !== undefined) {
              gold -= 80;
              const nid = nextUnitId++;
              units[nid] = { id: { owner: 0, id: nid, type: 26 }, owner: 0, type: args.UnitType, location: { x: 0, y: 1 }, activityType: null, Health: { damage: 0, maxDamage: 100 }, Movement: { movementMovesRemaining: 2, formationMaxMoves: 2 } };
            } else {
              gold -= 120;
            }
          }
          return true;
        },
      },
      PlayerOperations: {
        canStart: (_pid: any, _op: any, _args: any) => ({ Success: true }),
        sendRequest: (_pid: any, op: any, args: any) => {
          opsLog.push({ scope: 'PlayerOperations', op, args });
          if (op === PlayerOperationTypes.SET_TECH_TREE_NODE) currentTechHash = args.ProgressionTreeNodeType;
          if (op === PlayerOperationTypes.SET_CULTURE_TREE_NODE) currentCivicHash = args.ProgressionTreeNodeType;
          if (op === PlayerOperationTypes.SET_TECH_TREE_TARGET_NODE) techTargetHash = args.ProgressionTreeNodeType;
          if (op === PlayerOperationTypes.SET_CULTURE_TREE_TARGET_NODE) civicTargetHash = args.ProgressionTreeNodeType;
          if (op === PlayerOperationTypes.CHANGE_TRADITION) {
            const hash = GameInfo.Traditions.at(args.TraditionType).$hash;
            if (args.Action === 1 && !activeTraditions.includes(hash)) activeTraditions.push(hash);
            if (args.Action === 2) activeTraditions = activeTraditions.filter(h => h !== hash);
          }
          if (op === PlayerOperationTypes.CHANGE_GOVERNMENT) currentGovIdx = args.GovernmentType;
          return true;
        },
      },
      Combat: {
        simulateAttackAsync: (_cid: any, args: any) => {
          const token = { owner: 0, id: 999, type: 9 };
          setTimeout(() => {
            combatListeners.forEach(fn =>
              fn({
                QueryToken: { ...token },
                CombatType: args.CombatType,
                Attacker: { CombatStrength: 20, StrengthModifier: 0, DamageTo: 10 },
                Defender: { CombatStrength: 20, StrengthModifier: 0, DamageTo: 30, MaxHitPoints: 100 },
              }),
            );
          }, 5);
          return token;
        },
      },
    },
    GameInfo,
    Configuration: {
      getGame: () => ({ difficultyType: 1000, gameSpeedType: 1000, gameGUIDHexString: 'MUT1' }),
      getMap: () => ({ mapSizeTypeName: 'MAPSIZE_SMALL', mapSeed: 4242, mapName: 'Small' }),
    },
    Players: {
      get: (id: number) => players[id] ?? null,
      getAliveMajorIds: () => [0, 1],
      Districts: { get: () => ({ getDistrictHealth: () => 100, getDistrictMaxHealth: () => 100, getDistrictIsBesieged: () => false }) },
      Advisory: { get: () => ({ getTreeRecommendations: () => [], getBuildRecommendations: () => [] }) },
    },
    Cities: { get: (cid: any) => myCities.find(c => c.id.id === (cid?.id ?? cid)) ?? null },
    Units: {
      get: (cid: any) => units[cid?.id ?? cid] ?? null,
      getReachableMovement: () => [idx(1, 0), idx(2, 1)],
      getPathTo: (_cid: any, to: Loc) => ({ plots: [idx(1, 1), idx(to.x, to.y)], turns: [1, 2], obstacles: [] }),
    },
    Constructibles: { getByComponentID: () => null },
    MapUnits: { getUnits: (x: number, y: number) => Object.values(units).filter(u => u.location.x === x && u.location.y === y).map(u => u.id) },
    MapCities: { getCity: (x: number, y: number) => myCities.find(c => c.location.x === x && c.location.y === y)?.id ?? null },
    MapConstructibles: { getHiddenFilteredConstructibles: () => [] },
    Visibility: { isVisible: () => true },
    RevealedStates: REVEALED,
    GameplayMap: {
      getGridWidth: () => W,
      getGridHeight: () => H,
      getIndexFromXY: idx,
      getLocationFromIndex: (i: number) => ({ x: i % W, y: Math.floor(i / W) }),
      getPlotIndicesInRadius: () => [idx(1, 0)],
      getRevealedState: (_p: number, x: number) => (x <= 2 ? REVEALED.VISIBLE : x === 3 ? REVEALED.REVEALED : REVEALED.HIDDEN),
      getTerrainType: () => 1000,
      getFeatureType: () => -1,
      getResourceType: (x: number, y: number) => (x === 1 && y === 0 ? 1001 : -1),
      getYields: () => [[1000, 2], [1001, 1]],
      getOwner: (x: number, y: number) => (x === 0 && y === 1 ? 0 : -1),
      getPlotDistance: (x1: number, y1: number, x2: number, y2: number) => Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2)),
      isNaturalWonder: () => false,
      isVolcano: () => false,
    },
    UI: { isInGame: () => true },
    Network: {
      saveGame: (params: any) => { savedFiles.push(params); return true; },
      loadGame: (params: any) => { loadedFiles.push(params); return true; },
    },
    Database: { makeHash: (s: string) => `h:${s}`, query: () => [{ UnitType: 'UNIT_WARRIOR' }] },
    Locale: { compose: (k: string) => k },
    engine: { on: (_e: string, fn: any) => combatListeners.add(fn), off: (_e: string, fn: any) => combatListeners.delete(fn) },
    document: {
      querySelector: (sel: string) => (sel === 'small-narrative-event' ? { component: { targetStoryId: 777 } } : null),
      querySelectorAll: (sel: string) => (sel === 'fxs-reward-button' ? narrativeChoices : []),
      dispatchEvent: () => true,
    },
    window: { dispatchEvent: () => true },
    CustomEvent: class { constructor(public type: string, public init?: any) {} },
    location: { href: 'fs://game/root-game.html' },
    CityOperationTypes,
    CityCommandTypes,
    CityQueryType: { Constructible: 'C', Unit: 'U', Project: 'P' },
    CityOperationsParametersValues: { RemoveAt: 'RemoveAt', Swap: 'Swap' },
    UnitOperationTypes,
    UnitCommandTypes,
    UnitOperationMoveModifiers: { MOVE_IGNORE_UNEXPLORED_DESTINATION: 1, ATTACK: 16 },
    UnitActivityTypes: { HOLD: 75236491 },
    PlayerOperationTypes,
    PlayerOperationParameters: { Activate: 1, Deactivate: 2, Clear: 3 },
    OrderTypes: { ORDER_TOWN_UPGRADE: 'ORDER_TOWN_UPGRADE' },
    YieldTypes: { YIELD_FOOD: 0, YIELD_PRODUCTION: 1, YIELD_GOLD: 2, YIELD_DIPLOMACY: 3 },
    CultureSlotTypes: { POLICY_CULTURE_SLOT: 11, TRADITION_CULTURE_SLOT: 12, CRISIS_CULTURE_SLOT: 13 },
    ProgressionTreeNodeState: { NODE_STATE_OPEN: 2, NODE_STATE_IN_PROGRESS: 3, NODE_STATE_UNLOCKED: 4, NODE_STATE_FULLY_UNLOCKED: 5 },
    EndTurnBlockingTypes: { NONE: 0 },
    CombatTypes: { NO_COMBAT: 0, COMBAT_MELEE: 1, COMBAT_RANGED: 2 },
    AdvisorySubjectTypes: { CHOOSE_TECH: 'CHOOSE_TECH', CHOOSE_CULTURE: 'CHOOSE_CULTURE', PRODUCTION: 'PRODUCTION' },
    DiplomacyActionTargetTypes: { NO_DIPLOMACY_TARGET: -1 },
    DiplomacyActionGroups: { NO_DIPLOMACY_ACTION_GROUP: -1 },
    DiplomacyPlayerRelationships: { PLAYER_RELATIONSHIP_NEUTRAL: 5 },
    DiplomacyPlayerFirstMeets: { PLAYER_REALATIONSHIP_FIRSTMEET_FRIENDLY: 1, PLAYER_REALATIONSHIP_FIRSTMEET_NEUTRAL: 2, PLAYER_REALATIONSHIP_FIRSTMEET_UNFRIENDLY: 3 },
    DiplomacyResponseTypes: { DIPLOMACY_RESPONSE_ACCEPT: 1, DIPLOMACY_RESPONSE_REJECT: 2 },
    DiplomacyDealDirection: { OUTGOING: 0 },
    DiplomacyDealItemTypes: { AGREEMENTS: 'AGREEMENTS' },
    DiplomacyDealItemAgreementTypes: { MAKE_PEACE: 'MAKE_PEACE' },
    DiplomacyDealProposalActions: { PROPOSED: 1, ACCEPTED: 2, REJECTED: 3 },
    DiplomacyActionTypes: { DIPLOMACY_ACTION_FORM_ALLIANCE: 'DIPLOMACY_ACTION_FORM_ALLIANCE' },
    IndependentRelationship: { HOSTILE: 1, NEUTRAL: 2, FRIENDLY: 3 },
    ResourceTypes: { NO_RESOURCE: -1 },
    ProjectTypes: { NO_PROJECT: -1 },
    SaveLocations: { LOCAL_STORAGE: 0 },
    SaveLocationCategories: { NORMAL: 0, QUICKSAVE: 2 },
    SaveFileTypes: { GAME_STATE: 0 },
    GameStateStorage: { getGameConfigurationSaveType: () => 0 },
    ServerType: { SERVER_TYPE_NONE: 0 },
  };
  // Keep g.Game.turn synchronized with closure variable `turn`
  Object.defineProperty(g.Game, 'turn', { get: () => turn, set: v => { turn = v; } });
  return g;
}
