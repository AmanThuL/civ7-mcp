// Minimal mock of Civ VII UI globals (1.5.x shape). Map is 6x4, plot index = y*6+x.
// Player 0 is human, 1 is a met AI, 2 is unmet. Any call to a mutating method is recorded and throws.
type Loc = { x: number; y: number };
const W = 6, H = 4;
export const REVEALED = { HIDDEN: 0, REVEALED: 1, VISIBLE: 2 };
const MUTATOR = /^(send|force|change|set|grant|purchase|unlock|add|start|remove|gain|create|edit|kill|destroy|declare|request|transition|exit)([A-Z]|$)/;

// GameInfo tables in Civ 7 are not plain arrays (no .map()).
class Table {
  rows: any[];
  constructor(rows: Record<string, any>[]) { this.rows = rows.map((r, i) => ({ ...r, $index: i, $hash: 1000 + i })); }
  get length() { return this.rows.length; }
  at(i: number) { return this.rows[i]; }
  lookup(k: any) { return this.rows.find(r => r.$index === k || r.$hash === k || Object.values(r).includes(k)) ?? null; }
  forEach(fn: (r: any, i: number) => void) { this.rows.forEach(fn); }
  filter(fn: (r: any) => boolean) { return this.rows.filter(fn); }
  find(fn: (r: any) => boolean) { return this.rows.find(fn); }
  [Symbol.iterator]() { return this.rows[Symbol.iterator](); }
}

function trapped(root: any, mutations: string[]) {
  const wrap = (value: any, owner: any, path: string): any => {
    if (typeof value === 'function') return (...args: any[]) => wrap(value.apply(owner, args), undefined, `${path}()`);
    if (Array.isArray(value)) return value.map((v, i) => wrap(v, value, `${path}[${i}]`));
    if (!value || typeof value !== 'object' || value instanceof Table) return value;
    return new Proxy(value, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && MUTATOR.test(prop)) {
          return () => { mutations.push(`${path}.${prop}`); throw new Error(`mutation attempted: ${path}.${prop}`); };
        }
        return wrap(Reflect.get(target, prop, receiver), target, `${path}.${String(prop)}`);
      },
    });
  };
  return Object.fromEntries(Object.entries(root).map(([k, v]) => [k, wrap(v, root, k)]));
}

export function fakeGame(overrides: { revealed?: (x: number, y: number) => number } = {}) {
  const revealed = overrides.revealed ?? ((x: number) => (x <= 2 ? REVEALED.VISIBLE : x <= 3 ? REVEALED.REVEALED : REVEALED.HIDDEN));
  const GameInfo: any = {
    Yields: new Table([{ YieldType: 'YIELD_FOOD' }, { YieldType: 'YIELD_PRODUCTION' }, { YieldType: 'YIELD_GOLD' }]),
    Terrains: new Table([{ TerrainType: 'TERRAIN_GRASS' }, { TerrainType: 'TERRAIN_OCEAN' }]),
    Features: new Table([{ FeatureType: 'FEATURE_FOREST' }]),
    Resources: new Table([{ ResourceType: 'RESOURCE_HORSES', ResourceClassType: 'RESOURCECLASS_EMPIRE' }, { ResourceType: 'RESOURCE_SALT', ResourceClassType: 'RESOURCECLASS_CITY' }]),
    Units: new Table([{ UnitType: 'UNIT_WARRIOR', Name: 'LOC_UNIT_WARRIOR_NAME' }, { UnitType: 'UNIT_FOUNDER' }, { UnitType: 'UNIT_ARCHER' }]),
    Unit_Stats: new Table([{ UnitType: 'UNIT_WARRIOR', Combat: 20, RangedCombat: 0, Range: 0 }, { UnitType: 'UNIT_ARCHER', Combat: 10, RangedCombat: 20, Range: 2 }]),
    Constructibles: new Table([
      { ConstructibleType: 'BUILDING_GRANARY', Name: 'LOC_BUILDING_GRANARY_NAME' },
      { ConstructibleType: 'BUILDING_MONUMENT' },
      { ConstructibleType: 'BUILDING_PALACE' },
      { ConstructibleType: 'IMPROVEMENT_RUINS', Discovery: true },
    ]),
    Projects: new Table([{ ProjectType: 'PROJECT_TOWN_FISHING' }]),
    ProgressionTreeNodes: new Table([
      { ProgressionTreeNodeType: 'NODE_TECH_AQ_POTTERY' },
      { ProgressionTreeNodeType: 'NODE_CIVIC_AQ_MAIN_CHIEFDOM' },
      { ProgressionTreeNodeType: 'NODE_TECH_AQ_SAILING' },
    ]),
    Ages: new Table([{ AgeType: 'AGE_ANTIQUITY' }]),
    Governments: new Table([{ GovernmentType: 'GOVERNMENT_DESPOTISM' }]),
    Leaders: new Table([{ LeaderType: 'LEADER_ALPHA' }, { LeaderType: 'LEADER_BETA' }, { LeaderType: 'LEADER_SECRET' }]),
    Civilizations: new Table([{ CivilizationType: 'CIVILIZATION_ROMA' }]),
    Difficulties: new Table([{ DifficultyType: 'DIFFICULTY_IMMORTAL' }]),
    GameSpeeds: new Table([{ GameSpeedType: 'GAMESPEED_QUICK' }]),
    DiplomacyActions: new Table([{ DiplomacyActionType: 'DIPLOMACY_ACTION_GIVE_INFLUENCE_TOKEN', Name: 'LOC_GIVE_TOKEN_NAME' }]),
    Traditions: new Table([{ TraditionType: 'TRADITION_TOOL_MAKING' }, { TraditionType: 'TRADITION_CHARISMATIC_LEADER' }]),
    LegacyPaths: new Table([
      { LegacyPathType: 'LEGACY_PATH_ANTIQUITY_SCIENCE', Age: 'AGE_ANTIQUITY' },
      { LegacyPathType: 'LEGACY_PATH_EXPLORATION_SCIENCE', Age: 'AGE_EXPLORATION' },
    ]),
    AgeProgressionMilestones: new Table([
      { LegacyPathType: 'LEGACY_PATH_ANTIQUITY_SCIENCE', RequiredPathPoints: 3 },
      { LegacyPathType: 'LEGACY_PATH_ANTIQUITY_SCIENCE', RequiredPathPoints: 10 },
    ]),
  };
  const T = (table: string, i: number) => GameInfo[table].at(i).$hash;
  const idx = (x: number, y: number) => y * W + x;
  const units: Record<number, any> = {};
  const addUnit = (id: number, owner: number, typeIdx: number, loc: Loc) => {
    units[id] = {
      id: { owner, id, type: 26 },
      owner,
      type: T('Units', typeIdx),
      location: loc,
      name: `unit${id}`,
      isOnMap: true,
      Health: { damage: 10, maxDamage: 100 },
      Movement: { movementMovesRemaining: 2, formationMaxMoves: 2 },
    };
  };
  addUnit(1, 0, 0, { x: 1, y: 1 });
  addUnit(2, 0, 1, { x: 0, y: 0 });
  addUnit(6, 0, 2, { x: 0, y: 2 });
  addUnit(3, 1, 0, { x: 2, y: 2 });
  addUnit(4, 1, 0, { x: 3, y: 2 }); // Revealed, not visible -> must not export
  addUnit(5, 2, 0, { x: 5, y: 3 }); // Hidden -> must not export
  addUnit(7, 11, 0, { x: 2, y: 0 });

  const constructibles: Record<string, any> = {
    c1: { typeName: 'BUILDING_PALACE', complete: true, location: { x: 1, y: 2 } },
    c2: { typeName: 'BUILDING_GRANARY', complete: false, location: { x: 1, y: 2 } },
    c9: { typeName: 'BUILDING_SECRET_WONDER', complete: true, location: { x: 5, y: 0 } },
    d1: { typeName: 'IMPROVEMENT_RUINS', type: 'IMPROVEMENT_RUINS', complete: true, location: { x: 3, y: 0 } },
    d2: { typeName: 'IMPROVEMENT_RUINS', type: 'IMPROVEMENT_RUINS', complete: true, location: { x: 5, y: 1 } },
  };
  const city: any = {
    id: { owner: 0, id: 65536, type: 1 },
    owner: 0,
    name: 'LOC_CITY_NAME_CAPITAL',
    location: { x: 1, y: 2 },
    population: 5,
    isTown: false,
    isCapital: true,
    Yields: {
      getNetYield: (i: number) => [6, 4, 3][i],
      calculateAllBuildingsPlacements: () => ({
        buildings: [
          { constructibleType: T('Constructibles', 0), placements: [{ plotID: idx(1, 1), yieldChanges: [1, 0, 0] }, { plotID: idx(2, 1), yieldChanges: [2, 1, 0] }] },
          { constructibleType: T('Constructibles', 1), placements: [] },
        ],
      }),
    },
    Growth: { currentFood: 12, turnsUntilGrowth: 3, getNextGrowthFoodThreshold: () => ({ value: 30 }) },
    Happiness: { hasUnrest: false, turnsOfUnrest: 0 },
    BuildQueue: {
      getQueue: () => [{ type: 0, orderType: 1, constructibleType: T('Constructibles', 0) }],
      getTurnsLeft: (t: any) => (t === 'UNIT_WARRIOR' ? 3 : 4),
      getPercentComplete: () => 25,
    },
    Production: { getConstructibleProductionCost: () => 60, getUnitProductionCost: () => 25, getProjectProductionCost: () => 0 },
    Constructibles: { getIds: () => ['c1', 'c2'] },
    Resources: { getAssignedResourcesCap: () => 2, getAssignedResources: () => [{ uniqueResource: { resource: 1001 }, value: 13 }] },
  };
  const enemyCity: any = { id: { owner: 2, id: 77, type: 1 }, owner: 2, name: 'LOC_SECRET_CITY', location: { x: 5, y: 0 }, population: 9 };
  const rivalCity: any = { id: { owner: 1, id: 88, type: 1 }, owner: 1, name: 'LOC_CITY_NAME_RIVAL', location: { x: 2, y: 3 }, population: 4, plots: [{ x: 2, y: 3 }, { x: 1, y: 3 }] };
  const cities: Record<string, any> = { '65536': city, '77': enemyCity, '88': rivalCity };
  const SLOT = { POLICY_CULTURE_SLOT: 11, TRADITION_CULTURE_SLOT: 12, CRISIS_CULTURE_SLOT: 13 };
  const NODE = { NODE_STATE_INVALID: 0, NODE_STATE_CLOSED: 1, NODE_STATE_OPEN: 2, NODE_STATE_IN_PROGRESS: 3, NODE_STATE_UNLOCKED: 4, NODE_STATE_FULLY_UNLOCKED: 5 };
  const trees: Record<string, any> = {
    techTree: { nodes: [{ nodeType: T('ProgressionTreeNodes', 0), state: 3, progress: 10 }, { nodeType: T('ProgressionTreeNodes', 2), state: 2, progress: 0 }, { nodeType: 999, state: 5, progress: 0 }] },
    civicTree: { nodes: [{ nodeType: T('ProgressionTreeNodes', 1), state: 3, progress: 50 }] },
  };
  const players: Record<number, any> = {
    0: {
      id: 0,
      isHuman: true,
      isMajor: true,
      leaderType: T('Leaders', 0),
      civilizationType: T('Civilizations', 0),
      name: 'Leader Alpha',
      Treasury: { goldBalance: 158 },
      DiplomacyTreasury: { diplomacyBalance: 40 },
      Stats: {
        getNetYield: (i: number) => [10, 8, 4][i],
        numSettlements: 1,
        settlementCap: 3,
        getNumWonders: (...args: any[]) => {
          if (args.length < 2) throw new Error('Cohtml arity error: Stats.getNumWonders expects 2 args');
          return 0;
        },
      },
      Techs: {
        getResearching: () => ({ type: T('ProgressionTreeNodes', 0), progress: 10 }),
        getTurnsLeft: () => 2,
        getNodeCost: () => 40,
        getTreeType: () => 'techTree',
        getTurnsForNode: (n: number) => (n === T('ProgressionTreeNodes', 2) ? 5 : 2),
      },
      Culture: {
        getResearching: () => ({ type: T('ProgressionTreeNodes', 1) }),
        getTurnsLeft: () => 5,
        getNodeCost: () => 100,
        getTurnsForNode: () => 5,
        getActiveTree: () => 'civicTree',
        getGovernmentType: () => T('Governments', 0),
        getNumCultureSlots: (s: number) => (s === SLOT.TRADITION_CULTURE_SLOT ? 2 : 0),
        getActiveTraditions: (s: number) => (s === SLOT.TRADITION_CULTURE_SLOT ? [T('Traditions', 0)] : []),
        getUnlockedTraditions: (s: number) => (s === SLOT.TRADITION_CULTURE_SLOT ? [T('Traditions', 0), T('Traditions', 1)] : []),
        canSwapCultureSlot: () => false,
      },
      LegacyPaths: { getScore: () => 4 },
      Resources: {
        getCountResourcesToAssign: () => 0,
        getResources: () => [{ uniqueResource: { resource: 1001 }, value: 13, isOffMap: false }, { uniqueResource: { resource: 1000 }, value: 0, isOffMap: true }],
      },
      Happiness: { isInGoldenAge: () => false, getGoldenAgeTurnsLeft: () => 0, nextGoldenAgeThreshold: 164, getTraditionSlotSwapCost: () => 0 },
      Cities: { getCities: () => [city] },
      Units: { getUnitIds: () => [units[1].id, units[2].id, units[6].id] },
      Diplomacy: {
        hasMet: (p: number) => p === 1 || p === 11 || p === 12,
        isAtWarWith: (p: number) => p === 1,
        getRelationshipEnum: () => 7,
        getRelationshipLevel: () => -15,
        canDeclareWarOn: () => ({ Success: false, FailureReasons: ['Already at war'] }),
        canMakePeaceWith: (...args: any[]) => {
          if (args.length < 2) throw new Error('Cohtml arity error: Diplomacy.canMakePeaceWith expects 2 args');
          return { Success: false, FailureReasons: [] };
        },
      },
      AI: {
        getBestSettleLocationsForSettler: () => [
          { location: { x: 2, y: 0 }, factors: [{ positive: true, description: 'LOC_GOOD_COAST' }] },
          { location: { x: 5, y: 3 }, factors: [] },
        ],
      },
    },
    1: { id: 1, isMajor: true, leaderType: T('Leaders', 1), name: 'Leader Beta', LegacyPaths: { getScore: () => 6 } },
    11: { id: 11, isMajor: false, isIndependent: true, name: 'Tribe', Influence: { getSuzerain: () => -1, canBeBefriended: true } },
    12: { id: 12, isMajor: false, isIndependent: true, name: 'Hidden tribe', Influence: { getSuzerain: () => -1, canBeBefriended: true } },
    2: { id: 2, isMajor: true, leaderType: T('Leaders', 2), name: 'Secret', LegacyPaths: { getScore: () => 9 } },
  };
  const owners: Record<string, number> = { '1,2': 0, '5,0': 2 };
  const combatListeners = new Set<(r: any) => void>();
  const raw: any = {
    GameContext: { localPlayerID: 0 },
    Game: {
      turn: 43,
      age: T('Ages', 0),
      getTurnDate: () => '2000 BC',
      AgeProgressManager: {
        getCurrentAgeProgressionPoints: () => 30,
        getMaxAgeProgressionPoints: () => 200,
        canTransitionToNextAge: (...args: any[]) => {
          if (args.length < 1) throw new Error('Cohtml arity error: AgeProgressManager.canTransitionToNextAge expects 1 arg');
          return false;
        },
      },
      ProgressionTrees: { getTree: (_p: number, type: string) => trees[type] },
      Notifications: {
        getIdsForPlayer: () => [1, 2],
        getMessage: (id: number) => (id === 1 ? 'Choose Research' : 'Volcano Active'),
        getSummary: (id: number) => (id === 1 ? 'Choose a technology.' : 'Mount Ember is active.'),
        find: (id: number) => ({ Location: id === 1 ? { x: -9999, y: -9999 } : { x: 0, y: 3 } }),
      },
      Diplomacy: {
        getProjectDataForUI: () => [
          { actionTypeName: 'DIPLOMACY_ACTION_GIVE_INFLUENCE_TOKEN', actionDisplayName: '', actionGroup: 577665574, targetList1: [{ targetID: 11, costYieldD: 113 }, { targetID: 30, costYieldD: 113 }] },
          { actionTypeName: 'DIPLOMACY_ACTION_DENOUNCE', actionDisplayName: 'LOC_DENOUNCE', actionGroup: 297454018, targetList1: [{ targetID: 2, costYieldD: 40 }] },
          { actionTypeName: 'DIPLOMACY_ACTION_FORM_ALLIANCE', actionDisplayName: 'LOC_ALLY', actionGroup: 252236027, targetList1: [] },
        ],
        getPlayerEvents: (pid: number) =>
          pid === 0
            ? [
                { actionTypeName: 'DIPLOMACY_ACTION_MILITARY_AID', name: 'LOC_AID', initialPlayer: 1, targetPlayer: 0, progressScore: 0, completionScore: 10, gameTurnStart: 42, hidden: false },
                { actionTypeName: 'DIPLOMACY_ACTION_SECRET', name: 'LOC_X', initialPlayer: 2, targetPlayer: 1, hidden: false },
              ]
            : pid === 11
              ? [{ actionTypeName: 'DIPLOMACY_ACTION_GIVE_INFLUENCE_TOKEN', initialPlayer: 2, progressScore: 30, completionScore: 40, hidden: false }]
              : [],
      },
      IndependentPowers: {
        getIndependentPlayerIDAt: (x: number, y: number) => (x === 2 && y === 1 ? 11 : x === 5 && y === 2 ? 12 : -1),
        independentName: (id: number) => `LOC_INDEP_${id}`,
        getIndependentRelationship: () => 1,
      },
      CityOperations: {
        canStartQuery: (_c: any, _op: any, q: string) =>
          q === 'C' ? [{ index: 1, result: { Success: true } }, { index: 0, result: { Success: false } }] : q === 'U' ? [{ index: 0, result: { Success: true } }] : [],
      },
      Combat: {
        simulateAttackAsync: (_attacker: any, args: any) => {
          const token = { owner: 0, id: 4242, type: 9 };
          setTimeout(
            () =>
              combatListeners.forEach(fn =>
                fn({
                  QueryToken: { ...token },
                  CombatType: args.CombatType,
                  Attacker: { CombatStrength: 20, StrengthModifier: 0, DamageTo: 12 },
                  Defender: { CombatStrength: 20, StrengthModifier: 0, DamageTo: 30, MaxHitPoints: 100 },
                }),
              ),
            5,
          );
          return token;
        },
      },
    },
    GameInfo,
    Configuration: {
      getGame: () => ({ difficultyName: 'LOC_DIFFICULTY_IMMORTAL_NAME', difficultyType: T('Difficulties', 0), gameSpeedType: T('GameSpeeds', 0), gameGUIDHexString: 'ABCDEF12' }),
      getMap: () => ({ mapSizeTypeName: 'MAPSIZE_LARGE', mapSeed: 12345, mapName: 'LOC_MAP_CONTINENTS_NAME' }),
    },
    Players: {
      get: (id: number) => players[id] ?? null,
      getAliveMajorIds: () => [0, 1, 2],
      Districts: { get: () => ({ getDistrictHealth: () => 80, getDistrictMaxHealth: () => 100, getDistrictIsBesieged: () => false }) },
      Advisory: {
        get: () => ({
          getTreeRecommendations: ({ subject }: any) => (subject === 'CHOOSE_TECH' ? [{ recommendedClass: 'TREE', recommendedType: 2, whichAdvisors: ['h:ADVISOR_SCIENCE'] }] : []),
          getBuildRecommendations: () => [{ recommendedClass: 'h:UNIT', recommendedType: 0, whichAdvisors: ['h:ADVISOR_MILITARY'] }],
        }),
      },
    },
    Cities: { get: (id: any) => cities[String(id?.id ?? id)] ?? null },
    Units: {
      get: (id: any) => units[id?.id ?? id] ?? null,
      getReachableMovement: () => [idx(1, 0), idx(2, 1)],
      getPathTo: (_u: any, to: Loc) => ({ plots: [idx(1, 1), idx(to.x, to.y)], turns: [1, 2], obstacles: [] }),
    },
    Constructibles: { getByComponentID: (id: string) => constructibles[id] ?? null },
    MapUnits: { getUnits: (x: number, y: number) => Object.values(units).filter(u => u.location.x === x && u.location.y === y).map(u => u.id) },
    MapCities: {
      getCity: (x: number, y: number) => Object.values(cities).find(c => (c.plots ?? [c.location]).some((l: Loc) => l.x === x && l.y === y))?.id ?? null,
    },
    MapConstructibles: {
      getHiddenFilteredConstructibles: (x: number, y: number) =>
        Object.entries(constructibles)
          .filter(([, c]) => c.location.x === x && c.location.y === y)
          .map(([id]) => id),
    },
    Visibility: { isVisible: (_p: number, uid: any) => (uid?.id ?? uid) !== 4 },
    RevealedStates: REVEALED,
    GameplayMap: {
      getGridWidth: () => W,
      getGridHeight: () => H,
      getIndexFromXY: idx,
      getLocationFromIndex: (i: number) => ({ x: i % W, y: Math.floor(i / W) }),
      getRevealedState: (_p: number, x: number, y: number) => revealed(x, y),
      getTerrainType: (x: number) => (x === 4 ? T('Terrains', 1) : T('Terrains', 0)),
      getFeatureType: (x: number, y: number) => (x === 0 && y === 1 ? T('Features', 0) : -1),
      getResourceType: (x: number, y: number) => (x === 2 && y === 1 ? T('Resources', 0) : -1),
      getYields: (i: number) => (i === idx(1, 2) ? [[T('Yields', 0), 2], [T('Yields', 1), 1]] : []),
      getOwner: (x: number, y: number) => owners[`${x},${y}`] ?? -1,
      isNaturalWonder: (x: number, y: number) => x === 0 && y === 1,
      isVolcano: (x: number, y: number) => x === 0 && y === 3,
      isVolcanoActive: () => true,
      getVolcanoName: () => 'LOC_VOLCANO_EMBER',
      getPlotDistance: (x1: number, y1: number, x2: number, y2: number) => Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2)),
    },
    CityOperationTypes: { BUILD: 'BUILD' },
    CityQueryType: { Constructible: 'C', Unit: 'U', Project: 'P' },
    CultureSlotTypes: SLOT,
    ProgressionTreeNodeState: NODE,
    IndependentRelationship: { NOT_APPLICABLE: 0, HOSTILE: 1, NEUTRAL: 2, FRIENDLY: 3 },
    DiplomacyActionTargetTypes: { NO_DIPLOMACY_TARGET: -1 },
    DiplomacyActionGroups: { NO_DIPLOMACY_ACTION_GROUP: -1, DIPLOMACY_ACTION_GROUP_PROJECT: 577665574, DIPLOMACY_ACTION_GROUP_SANCTION: 297454018 },
    DiplomacyPlayerRelationships: { PLAYER_RELATIONSHIP_NEUTRAL: 5, PLAYER_RELATIONSHIP_HOSTILE: 7 },
    AdvisorySubjectTypes: { CHOOSE_TECH: 'CHOOSE_TECH', CHOOSE_CULTURE: 'CHOOSE_CULTURE', PRODUCTION: 'PRODUCTION' },
    CombatTypes: { NO_COMBAT: 0, COMBAT_MELEE: 1, COMBAT_RANGED: 2 },
    Database: { makeHash: (s: string) => `h:${s}`, query: (_db: string, sql: string) => (/FROM Units/i.test(sql) ? [{ UnitType: 'UNIT_WARRIOR' }] : null) },
    engine: { on: (_e: string, fn: any) => combatListeners.add(fn), off: (_e: string, fn: any) => combatListeners.delete(fn) },
    Locale: {
      compose: (k: string) =>
        ({
          LOC_CITY_NAME_CAPITAL: 'Roma',
          LOC_UNIT_WARRIOR_NAME: 'Warrior',
          LOC_BUILDING_GRANARY_NAME: 'Granary',
          LOC_MAP_CONTINENTS_NAME: 'Continents',
        } as Record<string, string>)[k] ?? k,
    },
  };
  const mutations: string[] = [];
  const g: any = trapped(raw, mutations);
  g.mutations = mutations;
  return g;
}
