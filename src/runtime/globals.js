// Shared global allowlist and pure helper utilities for the Civ VII 1.5.1 UI runtime.
// Keep this file free of imports: it is concatenated and injected into Cohtml V8 as text.
// Never call .map() on GameInfo.* tables — use forEach, filter, find, lookup only.

export const RUNTIME_GLOBALS = [
  'GameContext', 'Game', 'GameInfo', 'Configuration', 'Players', 'Cities', 'Units', 'Districts',
  'MapUnits', 'MapCities', 'MapConstructibles', 'Constructibles', 'Visibility', 'RevealedStates',
  'GameplayMap', 'Locale', 'Database', 'UI', 'Network', 'engine', 'document', 'window', 'CustomEvent',
  'CityOperationTypes', 'CityCommandTypes', 'CityQueryType', 'CityOperationsParametersValues',
  'UnitOperationTypes', 'UnitCommandTypes', 'UnitOperationMoveModifiers', 'UnitActivityTypes',
  'PlayerOperationTypes', 'PlayerOperationParameters', 'OrderTypes', 'YieldTypes',
  'CultureSlotTypes', 'ProgressionTreeNodeState', 'EndTurnBlockingTypes', 'CombatTypes',
  'AdvisorySubjectTypes', 'DiplomacyActionTargetTypes', 'DiplomacyActionGroups',
  'DiplomacyPlayerRelationships', 'DiplomacyPlayerFirstMeets', 'DiplomaticResponseTypes',
  'DiplomacyDealDirection', 'DiplomacyDealItemTypes', 'DiplomacyDealItemAgreementTypes',
  'DiplomacyDealProposalActions', 'DiplomacyActionTypes', 'IndependentRelationship',
  'ResourceTypes', 'ProjectTypes', 'SaveLocations', 'SaveLocationCategories', 'SaveFileTypes',
  'SaveTypes', 'GameStateStorage', 'ServerType', 'PlotWorkersManager', 'location',
];

export function makeHelpers(g) {
  const safe = (fn, fallback = null) => {
    try { return fn(); } catch { return fallback; }
  };
  const fail = message => { throw new Error(message); };
  const idOf = cid => (cid && typeof cid === 'object' ? cid.id : cid);
  const plain = value => {
    const cleaned = String(value ?? '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, ' ')
      .replace(/\[(icon|TIP|style|B|N|\/TIP|\/B|\/style)(:[^\]]*)?\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length <= 2000) return cleaned;
    let cut = cleaned.slice(0, 1999);
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    return `${cut}…`;
  };
  const text = key => {
    if (key === undefined || key === null || key === '') return '';
    return g.Locale && typeof g.Locale.compose === 'function' ? plain(g.Locale.compose(key)) : plain(key);
  };
  const typeName = (table, key, field) => {
    if (key === undefined || key === null || key === -1) return null;
    const tbl = g.GameInfo && g.GameInfo[table];
    if (!tbl || typeof tbl.lookup !== 'function') return `?${key}`;
    const row = tbl.lookup(key);
    return row ? row[field] : `?${key}`;
  };
  const enumName = (enumObj, val) => {
    if (!enumObj || val === undefined || val === null) return null;
    const found = Object.keys(enumObj).find(k => enumObj[k] === val);
    return found || String(val);
  };
  const hashOf = name => {
    if (g.Database && typeof g.Database.makeHash === 'function') return g.Database.makeHash(name);
    return name;
  };
  const num = (v, label) => (Number.isInteger(v) ? v : fail(`${label} must be an integer`));
  const yieldTypes = [];
  if (g.GameInfo && g.GameInfo.Yields && typeof g.GameInfo.Yields.forEach === 'function') {
    g.GameInfo.Yields.forEach(def => yieldTypes.push(def.YieldType));
  }
  const yieldMap = getter => {
    const out = {};
    yieldTypes.forEach((yt, i) => { out[yt] = safe(() => getter(i), null); });
    return out;
  };

  const requireInGame = () => {
    if (g.UI && typeof g.UI.isInGame === 'function' && g.UI.isInGame() !== true) {
      fail('Civ 7 is not currently in an active game (at main menu or loading screen).');
    }
    if (!g.Game || !Number.isInteger(g.Game.turn)) {
      fail('Game.turn is unavailable; ensure a match is loaded.');
    }
    const meId = g.GameContext && g.GameContext.localPlayerID;
    if (!Number.isInteger(meId)) fail('GameContext.localPlayerID is unavailable.');
    const me = g.Players && g.Players.get(meId);
    if (!me) fail(`Local player ${meId} is unavailable.`);
    return { meId, me, map: g.GameplayMap, R: g.RevealedStates };
  };

  const seen = (meId, x, y) => g.GameplayMap.getRevealedState(meId, num(x, 'x'), num(y, 'y'));
  const isRevealed = (meId, x, y) => seen(meId, x, y) !== g.RevealedStates.HIDDEN;
  const isVisible = (meId, x, y) => seen(meId, x, y) === g.RevealedStates.VISIBLE;
  const needRevealed = (meId, x, y) => (isRevealed(meId, x, y) ? true : fail(`Plot (${x},${y}) has not been revealed yet (fog of war).`));
  const needVisible = (meId, x, y) => (isVisible(meId, x, y) ? true : fail(`Plot (${x},${y}) is not currently visible (fog of war).`));
  const met = (me, meId, otherId) => otherId !== meId && safe(() => Boolean(me.Diplomacy && me.Diplomacy.hasMet(otherId)), false);

  const ownCity = (me, cityRef) => {
    const cities = safe(() => me.Cities.getCities(), []);
    if (typeof cityRef === 'number' || (typeof cityRef === 'string' && /^\d+$/.test(cityRef.trim()))) {
      const targetId = Number(cityRef);
      return cities.find(c => idOf(c.id) === targetId) || fail(`No own city with id ${targetId}`);
    }
    const q = String(cityRef ?? '').trim().toLowerCase();
    if (!q) fail('City id or name is required');
    const exact = cities.find(c => text(c.name).toLowerCase() === q || String(c.name).toLowerCase() === q);
    if (exact) return exact;
    const partial = cities.find(c => text(c.name).toLowerCase().includes(q));
    return partial || fail(`No own city matching "${cityRef}"`);
  };

  const ownUnit = (me, unitId) => {
    const target = num(unitId, 'unit');
    const cid = safe(() => me.Units.getUnitIds(), []).find(c => idOf(c) === target);
    if (!cid) fail(`No own unit with id ${target}`);
    const u = g.Units.get(cid);
    if (!u) fail(`Own unit ${target} could not be resolved`);
    return { cid, unit: u };
  };

  const locFromIndex = i => {
    const l = g.GameplayMap.getLocationFromIndex(i);
    return { x: l.x, y: l.y };
  };

  // Activity types that mark a unit as standing/done even if movementMovesRemaining > 0.
  const STANDING_ACTIVITY_CODES = new Set([
    75236491, // UnitActivityTypes.HOLD (verified live in Civ 7)
  ]);
  const STANDING_ACTIVITY_NAMES = new Set([
    'HOLD', 'SLEEP', 'FORTIFY', 'HEAL', 'REST_UNTIL_HEALED', 'ALERT', 'AUTOMATE_EXPLORE',
    'SENTRY', 'OPERATION',
    'ACTIVITY_HOLD', 'ACTIVITY_SLEEP', 'ACTIVITY_HEAL', 'ACTIVITY_ALERT',
    'ACTIVITY_SENTRY', 'ACTIVITY_OPERATION',
  ]);
  const activityName = u => {
    const act = safe(() => u.activityType, null);
    if (act === null || act === undefined || act === -1) return null;
    if (typeof act === 'string') return act;
    if (g.UnitActivityTypes) {
      const k = Object.keys(g.UnitActivityTypes).find(name => g.UnitActivityTypes[name] === act);
      if (k) return k;
    }
    if (act === 75236491) return 'HOLD';
    return String(act);
  };
  const isUnitReady = u => {
    const moves = safe(() => u.Movement.movementMovesRemaining, 0);
    if (!(moves > 0)) return false;
    const act = safe(() => u.activityType, null);
    if (act !== null && act !== undefined && STANDING_ACTIVITY_CODES.has(act)) return false;
    const name = activityName(u);
    if (name && STANDING_ACTIVITY_NAMES.has(name.toUpperCase())) return false;
    return true;
  };

  const resolveTableItem = (tableName, typeField, query) => {
    const tbl = g.GameInfo && g.GameInfo[tableName];
    if (!tbl || typeof tbl.forEach !== 'function') return null;
    const raw = String(query ?? '').trim();
    if (!raw) return null;
    const q = raw.toLowerCase();
    let exactKey = null;
    let exactName = null;
    let partial = null;
    tbl.forEach(row => {
      const key = String(row[typeField] ?? '');
      const locName = row.Name ? text(row.Name) : '';
      if (key.toLowerCase() === q) exactKey = row;
      else if (locName && locName.toLowerCase() === q) exactName = row;
      else if (!partial && locName && locName.toLowerCase().includes(q)) partial = row;
      else if (!partial && key.toLowerCase().includes(q)) partial = row;
    });
    return exactKey || exactName || partial || null;
  };

  const blockerHint = type => {
    const t = String(type || '');
    if (/TECH/i.test(t)) return 'set_research(category="tech")';
    if (/CULTURE|CIVIC/i.test(t)) return 'set_research(category="civic")';
    if (/PRODUCTION/i.test(t)) return 'set_city_production';
    if (/UNIT/i.test(t)) return 'move_unit / unit_action / skip_remaining_units';
    if (/GROWTH|POPULATION/i.test(t)) return 'get_city_growth_options -> place_city_population';
    if (/TRADITION|POLICY/i.test(t)) return 'get_policies -> set_policies';
    if (/GOVERNMENT/i.test(t)) return 'get_pending_choices(kind="government") -> resolve_choice';
    if (/GOLDEN_AGE|CELEBRATION/i.test(t)) return 'get_pending_choices(kind="celebration") -> resolve_choice';
    if (/NARRATIVE|DISCOVERY|STORY/i.test(t)) return 'get_pending_choices(kind="narrative") -> resolve_choice';
    if (/PLAYER_MET|FIRST_MEET/i.test(t)) return 'get_pending_choices(kind="first_meet") -> diplomatic_action(action="respond_first_meet")';
    if (/PANTHEON/i.test(t)) return 'get_pending_choices(kind="pantheon") -> resolve_choice';
    if (/RELIGION|BELIEF/i.test(t)) return 'get_pending_choices(kind="religion") -> resolve_choice';
    if (/ATTRIBUTE/i.test(t)) return 'get_pending_choices(kind="attribute") -> resolve_choice';
    if (/CITY_STATE_BONUS/i.test(t)) return 'get_pending_choices(kind="city_state_bonus") -> resolve_choice';
    if (/ADVISOR/i.test(t)) return 'dismiss_popups';
    if (/TOWN/i.test(t)) return 'set_town_focus(focus="confirm")';
    if (/RESOURCE/i.test(t)) return 'manage_resources(action="confirm")';
    if (/AGE_TRANSITION|CIVILIZATION|LEGACY/i.test(t)) return 'get_pending_choices(kind="age_transition") -> resolve_choice';
    return 'get_notifications / get_pending_choices';
  };

  const getEndTurnBlockers = (meId, me) => {
    const validCid = id => Boolean(id && (typeof id === 'object' ? id.id >= 0 : true));
    const blockers = [];
    const noneVal = g.EndTurnBlockingTypes ? g.EndTurnBlockingTypes.NONE : 0;
    const blockingType = safe(() => g.Game.Notifications.getEndTurnBlockingType(meId), noneVal);
    if (blockingType !== undefined && blockingType !== null && blockingType !== noneVal) {
      const bName = enumName(g.EndTurnBlockingTypes, blockingType);
      const bNotifId = safe(() => g.Game.Notifications.findEndTurnBlocking(meId, blockingType), null);
      const bMsg = validCid(bNotifId) ? safe(() => text(g.Game.Notifications.getMessage(bNotifId)), '') : '';
      blockers.push({ type: bName, message: bMsg || bName, hint: blockerHint(bName) });
    }
    const notifIds = safe(() => g.Game.Notifications.getIdsForPlayer(meId), []) || [];
    for (const nid of notifIds) {
      const blocks = safe(() => Boolean(g.Game.Notifications.getBlocksTurnAdvancement(nid)), false);
      if (!blocks) continue;
      const nTypeVal = safe(() => g.Game.Notifications.getType(nid), null);
      const nTypeName = nTypeVal !== null && nTypeVal !== undefined
        ? (typeName('Notifications', nTypeVal, 'NotificationType') || safe(() => g.Game.Notifications.getTypeName(nTypeVal), String(nTypeVal)))
        : 'UNKNOWN';
      if (blockers.some(b => b.notificationId && b.notificationId === idOf(nid))) continue;
      blockers.push({
        notificationId: idOf(nid),
        type: nTypeName,
        message: safe(() => text(g.Game.Notifications.getMessage(nid)), '') || nTypeName,
        summary: safe(() => text(g.Game.Notifications.getSummary(nid)), ''),
        hint: blockerHint(nTypeName),
      });
    }
    const readyUnits = safe(() => me.Units.getUnitIds(), [])
      .map(id => safe(() => g.Units.get(id), null))
      .filter(u => u && isUnitReady(u));
    if (readyUnits.length > 0 && !blockers.some(b => /UNIT/i.test(String(b.type)))) {
      blockers.push({
        type: 'READY_UNITS',
        message: `${readyUnits.length} unit(s) still have movement remaining`,
        unitIds: readyUnits.map(u => idOf(u.id)),
        hint: 'move_unit / unit_action / skip_remaining_units',
      });
    }
    return blockers;
  };

  const failureReasons = res => {
    if (!res) return ['Unknown failure'];
    const raw = res.FailureReasons;
    if (Array.isArray(raw) && raw.length) return raw.map(r => text(r));
    if (typeof raw === 'string' && raw) return [text(raw)];
    return ['Condition not met (canStart returned Success=false)'];
  };

  const plotYieldsObj = (x, y, meId) => {
    const pairs = safe(() => g.GameplayMap.getYields(g.GameplayMap.getIndexFromXY(x, y), meId), []) || [];
    const out = {};
    for (const [h, amount] of pairs) {
      const yt = typeName('Yields', h, 'YieldType');
      if (yt && amount) out[yt] = amount;
    }
    return out;
  };

  const plotYieldsArr = (x, y, meId) => {
    const pairs = safe(() => g.GameplayMap.getYields(g.GameplayMap.getIndexFromXY(x, y), meId), []) || [];
    const out = yieldTypes.map(() => 0);
    for (const [hash, amount] of pairs) {
      const row = g.GameInfo.Yields.lookup(hash);
      if (row) out[row.$index] = amount;
    }
    return out.some(v => v) ? out : null;
  };

  const ownerKind = (me, meId, ownerId) => {
    if (ownerId === -1 || ownerId === null || ownerId === undefined) return 'none';
    if (ownerId === meId) return 'self';
    const p = safe(() => g.Players.get(ownerId), null);
    if (!p) return 'unknown';
    if (p.isIndependent) return 'independent';
    if (p.isMinor) return 'city-state';
    return met(me, meId, ownerId) ? 'major' : 'unmet';
  };

  return {
    safe, fail, idOf, plain, text, typeName, enumName, hashOf, num, yieldTypes, yieldMap,
    requireInGame, seen, isRevealed, isVisible, needRevealed, needVisible, met,
    ownCity, ownUnit, locFromIndex, activityName, isUnitReady, resolveTableItem,
    blockerHint, getEndTurnBlockers, failureReasons, plotYieldsObj, plotYieldsArr, ownerKind,
  };
}
