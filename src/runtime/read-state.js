// Strictly read-only, fog-of-war filtered state readers for Civ VII 1.5.1.
// No imports (concatenated with globals.js before injection into Cohtml V8).
// Never call any mutating game API in this file.

export const READ_HANDLERS = {
  connectionInfo(g) {
    const h = makeHelpers(g);
    const inGame = h.safe(() => (g.UI && typeof g.UI.isInGame === 'function' ? Boolean(g.UI.isInGame()) : Boolean(g.Game && Number.isInteger(g.Game.turn))), false);
    const turn = inGame ? h.safe(() => g.Game.turn, null) : null;
    const meId = inGame ? h.safe(() => g.GameContext.localPlayerID, null) : null;
    const me = inGame && Number.isInteger(meId) ? h.safe(() => g.Players.get(meId), null) : null;
    const screenStack = h.safe(() => {
      if (!g.document) return [];
      const ignore = new Set(['UNIT-FLAG', 'ARMY-COMMANDER-FLAG', 'CITY-BANNER', 'DIV', 'PLOT-ICON', 'DISTRICT-HEALTH-BAR']);
      const tags = Array.from(g.document.querySelectorAll('.fullscreen > *'))
        .map(e => e.tagName)
        .filter(t => !ignore.has(t));
      return [...new Set(tags)];
    }, []);
    return {
      inGame,
      turn,
      age: inGame ? h.typeName('Ages', h.safe(() => g.Game.age, null), 'AgeType') : null,
      localPlayerId: meId,
      leader: me ? h.typeName('Leaders', me.leaderType, 'LeaderType') : null,
      civilization: me ? h.typeName('Civilizations', me.civilizationType, 'CivilizationType') : null,
      href: h.safe(() => (g.location ? String(g.location.href) : null), null),
      screenStack,
    };
  },

  overview(g) {
    const h = makeHelpers(g);
    const { meId, me, map, R } = h.requireInGame();
    const game = h.safe(() => g.Configuration.getGame(), {}) || {};
    const mapConf = h.safe(() => g.Configuration.getMap(), {}) || {};
    const w = map.getGridWidth();
    const ht = map.getGridHeight();
    let revealed = 0;
    let visible = 0;
    const volcanoesNear = [];
    const cities = h.safe(() => me.Cities.getCities(), []) || [];
    for (let y = 0; y < ht; y++) {
      for (let x = 0; x < w; x++) {
        const st = map.getRevealedState(meId, x, y);
        if (st === R.HIDDEN) continue;
        revealed++;
        if (st === R.VISIBLE) visible++;
        if (h.safe(() => map.isVolcano && map.isVolcano(x, y) && map.isVolcanoActive(x, y), false)) {
          const near = cities.some(c => h.safe(() => map.getPlotDistance(x, y, c.location.x, c.location.y), 99) <= 2);
          if (near) volcanoesNear.push({ name: h.text(h.safe(() => map.getVolcanoName(x, y), 'Volcano')), x, y });
        }
      }
    }

    const threats = [];
    const atWar = new Set();
    const metPlayers = h.safe(() => g.Players.getAliveMajorIds(), []).filter(id => h.met(me, meId, id)).map(id => {
      const p = g.Players.get(id);
      const war = h.safe(() => Boolean(me.Diplomacy.isAtWarWith(id)), false);
      if (war) atWar.add(id);
      const rel = h.safe(() => me.Diplomacy.getRelationshipEnum(id), null);
      return {
        id,
        name: h.text(p.name),
        leader: h.typeName('Leaders', p.leaderType, 'LeaderType'),
        leaderName: h.text(h.safe(() => g.GameInfo.Leaders.lookup(p.leaderType).Name, p.name)),
        atWar: war,
        relationship: h.enumName(g.DiplomacyPlayerRelationships, rel),
        relationshipLevel: h.safe(() => me.Diplomacy.getRelationshipLevel(id), null),
      };
    });

    const hostileIndeps = new Set();
    for (let id = 0; id < 64; id++) {
      const p = h.safe(() => g.Players.get(id), null);
      if (p && p.isIndependent && h.met(me, meId, id)) {
        const relVal = h.safe(() => g.Game.IndependentPowers.getIndependentRelationship(id, meId), null);
        if (h.enumName(g.IndependentRelationship, relVal) === 'HOSTILE') hostileIndeps.add(id);
      }
    }

    if (cities.length > 0) {
      for (let y = 0; y < ht; y++) {
        for (let x = 0; x < w; x++) {
          if (map.getRevealedState(meId, x, y) !== R.VISIBLE) continue;
          const uids = h.safe(() => g.MapUnits.getUnits(x, y), []) || [];
          for (const uid of uids) {
            const u = h.safe(() => g.Units.get(uid), null);
            if (!u || u.owner === meId || !h.safe(() => g.Visibility.isVisible(meId, uid), false)) continue;
            let bestDist = 99;
            let bestCity = '';
            for (const c of cities) {
              const d = h.safe(() => map.getPlotDistance(x, y, c.location.x, c.location.y), 99);
              if (d < bestDist) { bestDist = d; bestCity = h.text(c.name); }
            }
            if (bestDist <= 4) {
              const uType = h.typeName('Units', u.type, 'UnitType');
              threats.push({
                id: h.idOf(u.id),
                type: uType,
                name: h.text(h.safe(() => g.GameInfo.Units.lookup(u.type).Name, uType)),
                owner: h.met(me, meId, u.owner) || hostileIndeps.has(u.owner) ? u.owner : 'unmet',
                ownerKind: h.ownerKind(me, meId, u.owner),
                hostile: atWar.has(u.owner) || hostileIndeps.has(u.owner),
                x, y, nearestCity: bestCity, distance: bestDist,
              });
            }
          }
        }
      }
    }

    const nodeInfo = lib => {
      const cur = h.safe(() => lib.getResearching(), null);
      if (!cur || cur.type === undefined || cur.type === -1) return null;
      const t = h.typeName('ProgressionTreeNodes', cur.type, 'ProgressionTreeNodeType');
      return {
        node: t,
        name: h.text(h.safe(() => g.GameInfo.ProgressionTreeNodes.lookup(cur.type).Name, t)),
        progress: cur.progress ?? null,
        cost: h.safe(() => lib.getNodeCost(cur.type), null),
        turnsLeft: h.safe(() => lib.getTurnsLeft(), null),
      };
    };

    const ageType = h.typeName('Ages', h.safe(() => g.Game.age, null), 'AgeType');
    const legacyPaths = [];
    if (g.GameInfo.LegacyPaths) {
      g.GameInfo.LegacyPaths.filter(d => d.Age === ageType).forEach(d => {
        const ms = g.GameInfo.AgeProgressionMilestones
          ? g.GameInfo.AgeProgressionMilestones.filter(m => m.LegacyPathType === d.LegacyPathType).map(m => m.RequiredPathPoints)
          : [];
        const rivalScores = {};
        for (const p of metPlayers) {
          rivalScores[p.leaderName || p.name] = h.safe(() => g.Players.get(p.id).LegacyPaths.getScore(d.LegacyPathType), null);
        }
        legacyPaths.push({
          path: d.LegacyPathType,
          name: h.text(d.Name || d.LegacyPathType),
          score: h.safe(() => me.LegacyPaths.getScore(d.LegacyPathType), 0),
          max: ms.length ? Math.max(...ms) : null,
          milestones: ms,
          rivals: rivalScores,
        });
      });
    }

    const idleCities = cities
      .filter(c => !c.isTown && h.safe(() => c.BuildQueue.isEmpty || (c.BuildQueue.getQueue() || []).length === 0, true))
      .map(c => ({ id: h.idOf(c.id), name: h.text(c.name) }));
    const readyUnits = h.safe(() => me.Units.getUnitIds(), [])
      .map(id => h.safe(() => g.Units.get(id), null))
      .filter(u => u && h.isUnitReady(u)).length;
    const totalUnits = h.safe(() => me.Units.getUnitIds(), []).length;
    const blockers = h.getEndTurnBlockers(meId, me);
    const notifs = h.safe(() => g.Game.Notifications.getIdsForPlayer(meId), []).slice(0, 10).map(id => ({
      title: h.text(h.safe(() => g.Game.Notifications.getMessage(id), '')),
      summary: h.text(h.safe(() => g.Game.Notifications.getSummary(id), '')),
    }));

    return {
      meta: {
        turn: g.Game.turn,
        age: ageType,
        ageName: h.text(h.safe(() => g.GameInfo.Ages.lookup(g.Game.age).Name, ageType)),
        date: h.safe(() => { const d = g.Game.getTurnDate(); return d === null || d === undefined ? null : h.text(d); }, null),
        difficulty: h.typeName('Difficulties', game.difficultyType, 'DifficultyType'),
        difficultyName: h.text(game.difficultyName || h.safe(() => g.GameInfo.Difficulties.lookup(game.difficultyType).Name, '')),
        speed: h.typeName('GameSpeeds', game.gameSpeedType, 'GameSpeedType'),
        speedName: h.text(h.safe(() => g.GameInfo.GameSpeeds.lookup(game.gameSpeedType).Name, '')),
        mapName: game.mapName ? h.text(game.mapName) : mapConf.mapName ? h.text(mapConf.mapName) : null,
        mapSize: mapConf.mapSizeTypeName ?? null,
        mapSeed: mapConf.mapSeed ?? null,
        grid: { width: w, height: ht },
        localPlayerId: meId,
        leader: h.typeName('Leaders', me.leaderType, 'LeaderType'),
        leaderName: h.text(h.safe(() => g.GameInfo.Leaders.lookup(me.leaderType).Name, me.name)),
        civilization: h.typeName('Civilizations', me.civilizationType, 'CivilizationType'),
        civName: h.text(h.safe(() => g.GameInfo.Civilizations.lookup(me.civilizationType).Name, '')),
      },
      empire: {
        gold: h.safe(() => me.Treasury.goldBalance, null),
        influence: h.safe(() => me.DiplomacyTreasury.diplomacyBalance, null),
        netYields: h.yieldMap(i => me.Stats.getNetYield(i)),
        settlements: h.safe(() => me.Stats.numSettlements, cities.length),
        settlementCap: h.safe(() => me.Stats.settlementCap, null),
        numWonders: h.safe(() => me.Stats.getNumWonders(false, false), null),
        unassignedResources: h.safe(() => me.Resources.getCountResourcesToAssign(), 0),
        availableAttributes: h.safe(() => me.Identity.getWildcardPoints(), 0),
      },
      age: {
        points: h.safe(() => g.Game.AgeProgressManager.getCurrentAgeProgressionPoints(), null),
        max: h.safe(() => g.Game.AgeProgressManager.getMaxAgeProgressionPoints(), null),
        isFinalAge: h.safe(() => Boolean(g.Game.AgeProgressManager.isFinalAge), false),
        canTransition: h.safe(() => Boolean(g.Game.AgeProgressManager.isAgeOver) && Boolean(g.Game.AgeProgressManager.canTransitionToNextAge(meId)), false),
      },
      goldenAge: {
        active: h.safe(() => Boolean(me.Happiness.isInGoldenAge()), false),
        turnsLeft: h.safe(() => (me.Happiness.isInGoldenAge() ? me.Happiness.getGoldenAgeTurnsLeft() : null), null),
        nextThreshold: h.safe(() => me.Happiness.nextGoldenAgeThreshold, null),
      },
      research: {
        tech: nodeInfo(me.Techs),
        civic: nodeInfo(me.Culture),
        government: h.typeName('Governments', h.safe(() => me.Culture.getGovernmentType(), null), 'GovernmentType'),
      },
      exploration: {
        revealed,
        visible,
        total: w * ht,
        pct: w * ht ? Math.round((revealed / (w * ht)) * 100) : 0,
      },
      counts: {
        cities: cities.filter(c => !c.isTown).length,
        towns: cities.filter(c => c.isTown).length,
        totalUnits,
        readyUnits,
      },
      idleCities,
      threats,
      volcanoesNear,
      legacyPaths,
      players: metPlayers,
      blockers,
      notifications: notifs,
      landmarkSeed: {
        meta: { grid: { width: w, height: ht } },
        cities: cities.map(c => ({ name: h.text(c.name), x: c.location.x, y: c.location.y })),
        foreign: { cities: [] },
        map: { naturalWonders: [], plots: [] },
        names: {},
      },
    };
  },

  units(g) {
    const h = makeHelpers(g);
    const { meId, me, map, R } = h.requireInGame();
    const cities = h.safe(() => me.Cities.getCities(), []) || [];
    const describe = (u, isOwn) => {
      const uType = h.typeName('Units', u.type, 'UnitType');
      const def = h.safe(() => g.GameInfo.Units.lookup(u.type), null);
      const stats = h.safe(() => (g.GameInfo.Unit_Stats ? g.GameInfo.Unit_Stats.lookup(uType) : null), null);
      const maxHp = h.safe(() => u.Health.maxDamage, 100);
      const dmg = h.safe(() => u.Health.damage, 0);
      const moves = h.safe(() => u.Movement.movementMovesRemaining, 0);
      const maxMoves = h.safe(() => u.Movement.formationMaxMoves ?? u.Movement.maxMoves, null);
      const row = {
        id: h.idOf(u.id),
        type: uType,
        name: h.text(def && def.Name ? def.Name : u.name || uType),
        x: u.location.x,
        y: u.location.y,
        hp: maxHp - dmg,
        maxHp,
        moves,
        maxMoves,
        combat: stats ? stats.Combat : null,
        ranged: stats && stats.RangedCombat ? stats.RangedCombat : null,
        range: stats && stats.Range ? stats.Range : null,
        isEmbarked: h.safe(() => Boolean(u.isEmbarked), false),
      };
      if (isOwn) {
        row.activity = h.activityName(u);
        row.ready = h.isUnitReady(u);
        row.armyId = h.safe(() => (u.armyId && h.idOf(u.armyId) >= 0 ? h.idOf(u.armyId) : null), null);
        row.isCommander = h.safe(() => Boolean(def && def.CanCommand), false);
        row.canFoundCity = h.safe(() => Boolean(g.UnitOperationTypes && g.UnitOperationTypes.FOUND_CITY && g.Game.UnitOperations.canStart(u.id, g.UnitOperationTypes.FOUND_CITY, {}, false).Success), false);
        row.canMakeTradeRoute = h.safe(() => Boolean(def && def.MakeTradeRoute), false);
        row.canUpgrade = h.safe(() => Boolean(g.Game.UnitCommands.canStart(u.id, 'UNITCOMMAND_UPGRADE', {}, false).Success), false);
        row.level = h.safe(() => u.Experience.getLevel, 0);
        row.canPromote = Boolean(def && def.CanEarnExperience && h.safe(() => (u.Experience.storedPromotionPoints ?? 0) > 0, false));
      } else {
        row.owner = h.met(me, meId, u.owner) ? u.owner : 'unmet';
        row.ownerKind = h.ownerKind(me, meId, u.owner);
        let best = null;
        for (const c of cities) {
          const d = h.safe(() => map.getPlotDistance(u.location.x, u.location.y, c.location.x, c.location.y), 99);
          if (!best || d < best.d) best = { d, name: h.text(c.name) };
        }
        row.nearestCity = best ? best.name : null;
        row.distanceToNearestCity = best ? best.d : null;
      }
      return row;
    };

    const own = h.safe(() => me.Units.getUnitIds(), [])
      .map(id => h.safe(() => g.Units.get(id), null))
      .filter(Boolean)
      .map(u => describe(u, true));

    const foreign = [];
    const w = map.getGridWidth();
    const ht = map.getGridHeight();
    for (let y = 0; y < ht; y++) {
      for (let x = 0; x < w; x++) {
        if (map.getRevealedState(meId, x, y) !== R.VISIBLE) continue;
        for (const uid of h.safe(() => g.MapUnits.getUnits(x, y), []) || []) {
          const u = h.safe(() => g.Units.get(uid), null);
          if (!u || u.owner === meId || !h.safe(() => g.Visibility.isVisible(meId, uid), false)) continue;
          foreign.push(describe(u, false));
        }
      }
    }
    foreign.sort((a, b) => (a.distanceToNearestCity ?? 99) - (b.distanceToNearestCity ?? 99));
    return { own, foreign };
  },

  cities(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const distLib = h.safe(() => g.Players.Districts.get(meId), null);
    const cities = (h.safe(() => me.Cities.getCities(), []) || []).map(c => {
      const q = c.BuildQueue;
      const queue = q ? h.safe(() => q.getQueue(), []).map(item => {
        const isCon = item.constructibleType !== undefined && item.constructibleType !== -1;
        const isUnit = item.unitType !== undefined && item.unitType !== -1;
        const itemType = isCon
          ? h.typeName('Constructibles', item.constructibleType, 'ConstructibleType')
          : isUnit
            ? h.typeName('Units', item.unitType, 'UnitType')
            : h.typeName('Projects', item.projectType, 'ProjectType');
        const tbl = isCon ? 'Constructibles' : isUnit ? 'Units' : 'Projects';
        return {
          item: itemType,
          name: h.text(h.safe(() => g.GameInfo[tbl].lookup(itemType).Name, itemType)),
          turnsLeft: h.safe(() => q.getTurnsLeft(item.type), null),
          percent: h.safe(() => q.getPercentComplete(item.type), null),
        };
      }) : [];

      const buildings = h.safe(() => c.Constructibles.getIds(), [])
        .map(id => h.safe(() => g.Constructibles.getByComponentID(id), null))
        .filter(Boolean)
        .map(inst => {
          const t = h.typeName('Constructibles', inst.typeName ?? inst.type, 'ConstructibleType');
          return {
            type: t,
            name: h.text(h.safe(() => g.GameInfo.Constructibles.lookup(t).Name, t)),
            complete: Boolean(inst.complete),
            damaged: Boolean(inst.damaged),
          };
        });

      const growth = c.Growth ? {
        food: h.safe(() => c.Growth.currentFood, 0),
        threshold: h.safe(() => c.Growth.getNextGrowthFoodThreshold().value, null),
        turnsUntilGrowth: h.safe(() => c.Growth.turnsUntilGrowth, null),
        growthType: h.safe(() => c.Growth.growthType, null),
        projectType: h.safe(() => c.Growth.projectType, null),
      } : null;

      return {
        id: h.idOf(c.id),
        name: h.text(c.name),
        x: c.location.x,
        y: c.location.y,
        population: c.population,
        isTown: Boolean(c.isTown),
        isCapital: Boolean(c.isCapital),
        netYields: h.yieldMap(i => c.Yields.getNetYield(i)),
        growth,
        unrest: c.Happiness ? { hasUnrest: Boolean(c.Happiness.hasUnrest), turns: h.safe(() => c.Happiness.turnsOfUnrest, 0) } : null,
        defense: distLib ? {
          hp: h.safe(() => distLib.getDistrictHealth(c.location), null),
          maxHp: h.safe(() => distLib.getDistrictMaxHealth(c.location), null),
          besieged: h.safe(() => Boolean(distLib.getDistrictIsBesieged(c.location)), false),
        } : null,
        queue,
        buildings,
        resourceSlots: {
          cap: h.safe(() => c.Resources.getAssignedResourcesCap(), null),
          assigned: h.safe(() => c.Resources.getAssignedResources(), []).map(r => {
            const t = h.typeName('Resources', r.uniqueResource.resource, 'ResourceType');
            return { type: t, name: h.text(h.safe(() => g.GameInfo.Resources.lookup(r.uniqueResource.resource).Name, t)) };
          }),
        },
        townUpgradeCost: c.isTown ? h.safe(() => c.Gold.getTownUpgradeCost(), null) : null,
        workers: h.safe(() => c.Workers.getNumWorkers(false), null),
        workerCap: h.safe(() => c.Workers.getCityWorkerCap(), null),
      };
    });
    return { cities, gold: h.safe(() => me.Treasury.goldBalance, null) };
  },

  cityProduction(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    const includePlacements = args.includePlacements !== false;
    const queue = c.BuildQueue;
    const gold = h.safe(() => me.Treasury.goldBalance, 0);

    const buildKinds = [
      ['Constructible', 'Constructibles', 'ConstructibleType', 'getConstructibleProductionCost'],
      ['Unit', 'Units', 'UnitType', 'getUnitProductionCost'],
      ['Project', 'Projects', 'ProjectType', 'getProjectProductionCost'],
    ];
    const buildable = [];
    for (const [query, table, field, costFn] of buildKinds) {
      const qType = g.CityQueryType && g.CityQueryType[query];
      if (!qType) continue;
      const rows = h.safe(() => g.Game.CityOperations.canStartQuery(c.id, g.CityOperationTypes.BUILD, qType), []) || [];
      for (const r of rows) {
        if (!r.result || !r.result.Success) continue;
        const item = h.typeName(table, r.index, field);
        buildable.push({
          kind: query,
          item,
          name: h.text(h.safe(() => g.GameInfo[table].lookup(item).Name, item)),
          cost: h.safe(() => c.Production[costFn](item), null),
          turns: queue ? h.safe(() => queue.getTurnsLeft(item), null) : null,
        });
      }
    }

    const purchasable = [];
    if (g.CityCommandTypes && g.CityCommandTypes.PURCHASE && g.Game.CityCommands && typeof g.Game.CityCommands.canStartQuery === 'function') {
      for (const [query, table, field] of buildKinds.slice(0, 2)) {
        const qType = g.CityQueryType && g.CityQueryType[query];
        if (!qType) continue;
        const rows = h.safe(() => g.Game.CityCommands.canStartQuery(c.id, g.CityCommandTypes.PURCHASE, qType), []) || [];
        for (const r of rows) {
          if (!r.result || !r.result.Success) continue;
          const item = h.typeName(table, r.index, field);
          const goldCost = r.result.Cost ?? h.safe(() => (query === 'Unit' ? c.Gold.getUnitPurchaseCost(g.YieldTypes.YIELD_GOLD, item) : c.Gold.getBuildingPurchaseCost(g.YieldTypes.YIELD_GOLD, item)), null);
          purchasable.push({
            kind: query,
            item,
            name: h.text(h.safe(() => g.GameInfo[table].lookup(item).Name, item)),
            goldCost,
            affordable: goldCost === null || gold >= goldCost,
          });
        }
      }
    }

    let placements = [];
    if (includePlacements && c.Yields && typeof c.Yields.calculateAllBuildingsPlacements === 'function') {
      const res = h.safe(() => c.Yields.calculateAllBuildingsPlacements(), null);
      if (res && Array.isArray(res.buildings)) {
        placements = res.buildings.filter(b => b.placements && b.placements.length).map(b => {
          const item = h.typeName('Constructibles', b.constructibleType, 'ConstructibleType');
          const best = b.placements.map(p => ({
            ...h.locFromIndex(p.plotID),
            total: p.yieldChanges.reduce((a, v) => a + v, 0),
            yields: Object.fromEntries(p.yieldChanges.map((v, i) => [h.yieldTypes[i], v]).filter(([, v]) => v)),
          })).sort((a, b2) => b2.total - a.total).slice(0, 3);
          return { item, name: h.text(h.safe(() => g.GameInfo.Constructibles.lookup(item).Name, item)), best };
        });
      }
    }

    return {
      city: { id: h.idOf(c.id), name: h.text(c.name), isTown: Boolean(c.isTown) },
      gold,
      buildable,
      purchasable,
      placements,
      townUpgradeCost: c.isTown ? h.safe(() => c.Gold.getTownUpgradeCost(), null) : null,
    };
  },

  cityGrowth(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me, map } = h.requireInGame();
    const targets = args.city ? [h.ownCity(me, args.city)] : (h.safe(() => me.Cities.getCities(), []) || []);
    const out = [];
    for (const c of targets) {
      const expandPlots = [];
      const radiusPlots = h.safe(() => map.getPlotIndicesInRadius(c.location.x, c.location.y, 3), []) || [];
      for (const idx of radiusPlots) {
        const l = h.locFromIndex(idx);
        const canExp = h.safe(() => g.Game.CityCommands.canStart(c.id, g.CityCommandTypes.EXPAND, { X: l.x, Y: l.y }, false).Success, false);
        if (!canExp) continue;
        expandPlots.push({
          x: l.x, y: l.y,
          terrain: h.typeName('Terrains', map.getTerrainType(l.x, l.y), 'TerrainType'),
          feature: h.typeName('Features', map.getFeatureType(l.x, l.y), 'FeatureType'),
          resource: h.typeName('Resources', map.getResourceType(l.x, l.y), 'ResourceType'),
          yields: h.plotYieldsObj(l.x, l.y, meId),
        });
      }
      const specialistPlots = [];
      const workerInfo = h.safe(() => c.Workers.GetAllPlacementInfo(), []) || [];
      for (const w of workerInfo) {
        const idx = w.plotIndex ?? w.plotID ?? w.location;
        if (typeof idx === 'number') {
          const l = h.locFromIndex(idx);
          const canWork = h.safe(() => g.Game.PlayerOperations.canStart(meId, g.PlayerOperationTypes.ASSIGN_WORKER, { Location: idx, Amount: 1 }, false).Success, false);
          if (canWork || workerInfo.length > 0) {
            specialistPlots.push({ x: l.x, y: l.y, plotIndex: idx, info: w.yieldChanges || null, canAssign: canWork });
          }
        }
      }
      out.push({
        city: { id: h.idOf(c.id), name: h.text(c.name) },
        expandPlots: expandPlots.slice(0, 20),
        specialistPlots: specialistPlots.slice(0, 15),
      });
    }
    return { cities: out };
  },

  mapArea(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me, map, R } = h.requireInGame();
    const cx = h.num(args.centerX, 'centerX');
    const cy = h.num(args.centerY, 'centerY');
    const radius = Math.min(Math.max(Number(args.radius ?? 3) || 3, 1), 8);
    const w = map.getGridWidth();
    const ht = map.getGridHeight();
    const plots = [];
    for (let y = 0; y < ht; y++) {
      for (let x = 0; x < w; x++) {
        const d = h.safe(() => map.getPlotDistance(cx, cy, x, y), 99);
        if (d > radius) continue;
        const st = map.getRevealedState(meId, x, y);
        if (st === R.HIDDEN) continue;
        const visible = st === R.VISIBLE;
        const ownerId = map.getOwner(x, y);
        const cityId = h.safe(() => g.MapCities.getCity(x, y), null);
        const cityObj = cityId ? h.safe(() => g.Cities.get(cityId), null) : null;
        const isCityCenter = cityObj && cityObj.location.x === x && cityObj.location.y === y;
        const units = visible ? (h.safe(() => g.MapUnits.getUnits(x, y), []) || [])
          .map(uid => h.safe(() => g.Units.get(uid), null))
          .filter(u => u && (u.owner === meId || h.safe(() => g.Visibility.isVisible(meId, u.id), false)))
          .map(u => {
            const ut = h.typeName('Units', u.type, 'UnitType');
            return {
              id: h.idOf(u.id),
              type: ut,
              name: h.text(h.safe(() => g.GameInfo.Units.lookup(u.type).Name, ut)),
              owner: u.owner === meId || h.met(me, meId, u.owner) ? u.owner : 'unmet',
              ownerKind: h.ownerKind(me, meId, u.owner),
            };
          }) : [];
        const cons = (h.safe(() => g.MapConstructibles.getHiddenFilteredConstructibles(x, y), []) || [])
          .map(cid => h.safe(() => g.Constructibles.getByComponentID(cid), null))
          .filter(Boolean)
          .map(c => h.typeName('Constructibles', c.typeName ?? c.type, 'ConstructibleType'));
        plots.push({
          x, y, distance: d, seen: visible ? 'V' : 'R',
          terrain: h.typeName('Terrains', map.getTerrainType(x, y), 'TerrainType'),
          feature: h.typeName('Features', map.getFeatureType(x, y), 'FeatureType'),
          resource: h.typeName('Resources', map.getResourceType(x, y), 'ResourceType'),
          isNaturalWonder: h.safe(() => Boolean(map.isNaturalWonder && map.isNaturalWonder(x, y)), false),
          isVolcano: h.safe(() => Boolean(map.isVolcano && map.isVolcano(x, y)), false),
          owner: ownerId === meId || ownerId === -1 || h.met(me, meId, ownerId) ? ownerId : 'unmet',
          ownerKind: h.ownerKind(me, meId, ownerId),
          yields: h.plotYieldsObj(x, y, meId),
          constructibles: cons,
          city: isCityCenter && (cityObj.owner === meId || h.met(me, meId, cityObj.owner) || visible)
            ? {
              name: cityObj.owner === meId || h.met(me, meId, cityObj.owner) ? h.text(cityObj.name) : null,
              ownerKind: h.ownerKind(me, meId, cityObj.owner),
              population: visible ? cityObj.population : null,
            }
            : null,
          units,
        });
      }
    }
    return { center: { x: cx, y: cy }, radius, plots };
  },

  // Returns a full fog-filtered snapshot shaped for src/geography.ts and src/where.ts.
  strategicMap(g) {
    const h = makeHelpers(g);
    const { meId, me, map, R } = h.requireInGame();
    const nameKeys = {};
    const tn = (table, key, field) => {
      if (key === undefined || key === null || key === -1) return null;
      const row = g.GameInfo[table] && g.GameInfo[table].lookup(key);
      if (!row) return `?${key}`;
      if (row.Name && !(row[field] in nameKeys)) nameKeys[row[field]] = row.Name;
      return row[field];
    };
    const w = map.getGridWidth();
    const ht = map.getGridHeight();
    const cities = (h.safe(() => me.Cities.getCities(), []) || []).map(c => ({
      id: h.idOf(c.id), name: h.text(c.name), x: c.location.x, y: c.location.y,
      population: c.population, isTown: Boolean(c.isTown), isCapital: Boolean(c.isCapital),
      resourceSlots: {
        cap: h.safe(() => c.Resources.getAssignedResourcesCap(), null),
        assigned: h.safe(() => c.Resources.getAssignedResources(), []).map(r => tn('Resources', r.uniqueResource.resource, 'ResourceType')),
      },
      defense: h.safe(() => {
        const d = g.Players.Districts.get(meId);
        return { hp: d.getDistrictHealth(c.location), maxHp: d.getDistrictMaxHealth(c.location), besieged: Boolean(d.getDistrictIsBesieged(c.location)) };
      }, null),
    }));
    const units = h.safe(() => me.Units.getUnitIds(), []).map(id => h.safe(() => g.Units.get(id), null)).filter(Boolean).map(u => {
      const t = tn('Units', u.type, 'UnitType');
      const stats = g.GameInfo.Unit_Stats ? g.GameInfo.Unit_Stats.lookup(t) : null;
      return { id: h.idOf(u.id), type: t, x: u.location.x, y: u.location.y, combat: stats ? stats.Combat : null, ranged: stats && stats.RangedCombat ? stats.RangedCombat : null };
    });
    const ageType = tn('Ages', g.Game.age, 'AgeType');
    const legacyList = g.GameInfo.LegacyPaths ? g.GameInfo.LegacyPaths.filter(d => d.Age === ageType).map(d => d.LegacyPathType) : [];
    const players = h.safe(() => g.Players.getAliveMajorIds(), []).filter(id => h.met(me, meId, id)).map(id => {
      const p = g.Players.get(id);
      const rel = h.safe(() => me.Diplomacy.getRelationshipEnum(id), null);
      const canWar = h.safe(() => me.Diplomacy.canDeclareWarOn(id), null);
      const warReasons = canWar && (
        (Array.isArray(canWar.FailureReasons) && canWar.FailureReasons.length) ||
        (typeof canWar.FailureReasons === 'string' && canWar.FailureReasons)
      ) ? h.failureReasons(canWar) : [];
      return {
        id, name: h.text(p.name), leader: tn('Leaders', p.leaderType, 'LeaderType'),
        atWar: h.safe(() => Boolean(me.Diplomacy.isAtWarWith(id)), false),
        relationship: h.enumName(g.DiplomacyPlayerRelationships, rel),
        relationshipLevel: h.safe(() => me.Diplomacy.getRelationshipLevel(id), null),
        canDeclareWar: { success: Boolean(canWar && canWar.Success), reasons: warReasons },
        legacyScores: Object.fromEntries(legacyList.map(lp => [lp, h.safe(() => p.LegacyPaths.getScore(lp), null)])),
      };
    });
    const plots = [];
    const foreignUnits = [];
    const foreignCities = [];
    const naturalWonders = [];
    const volcanoes = [];
    const discoveries = [];
    const independentAt = {};
    const resourceClasses = {};
    for (let y = 0; y < ht; y++) {
      for (let x = 0; x < w; x++) {
        const st = map.getRevealedState(meId, x, y);
        if (st === R.HIDDEN) continue;
        const visible = st === R.VISIBLE;
        const indId = h.safe(() => g.Game.IndependentPowers.getIndependentPlayerIDAt(x, y), -1);
        if (indId >= 0 && !(indId in independentAt)) independentAt[indId] = { x, y };
        for (const cid of h.safe(() => g.MapConstructibles.getHiddenFilteredConstructibles(x, y), []) || []) {
          const inst = h.safe(() => g.Constructibles.getByComponentID(cid), null);
          const info = inst && g.GameInfo.Constructibles.lookup(inst.type);
          if (info && info.Discovery) discoveries.push({ x, y, type: tn('Constructibles', inst.type, 'ConstructibleType') });
        }
        if (h.safe(() => map.isVolcano && map.isVolcano(x, y), false)) {
          volcanoes.push({ x, y, name: h.text(map.getVolcanoName(x, y)), active: Boolean(map.isVolcanoActive(x, y)) });
        }
        if (h.safe(() => map.isNaturalWonder && map.isNaturalWonder(x, y), false)) {
          const wonder = tn('Features', map.getFeatureType(x, y), 'FeatureType');
          if (!naturalWonders.some(nw => nw.type === wonder)) naturalWonders.push({ type: wonder, x, y });
        }
        const resRow = h.safe(() => g.GameInfo.Resources.lookup(map.getResourceType(x, y)), null);
        if (resRow) resourceClasses[resRow.ResourceType] = resRow.ResourceClassType || null;
        plots.push([x, y, visible ? 'V' : 'R', tn('Terrains', map.getTerrainType(x, y), 'TerrainType'),
          tn('Features', map.getFeatureType(x, y), 'FeatureType'),
          tn('Resources', map.getResourceType(x, y), 'ResourceType'), map.getOwner(x, y), h.plotYieldsArr(x, y, meId)]);
        const cid = h.safe(() => g.MapCities.getCity(x, y), null);
        const cObj = cid ? h.safe(() => g.Cities.get(cid), null) : null;
        if (cObj && cObj.location.x === x && cObj.location.y === y && cObj.owner !== meId && (h.met(me, meId, cObj.owner) || visible)) {
          foreignCities.push({ x, y, owner: h.met(me, meId, cObj.owner) ? cObj.owner : 'unmet', ownerKind: h.ownerKind(me, meId, cObj.owner),
            name: h.met(me, meId, cObj.owner) ? h.text(cObj.name) : null, population: visible ? cObj.population : null });
        }
        if (!visible) continue;
        for (const uid of h.safe(() => g.MapUnits.getUnits(x, y), []) || []) {
          const u = h.safe(() => g.Units.get(uid), null);
          if (!u || u.owner === meId || !h.safe(() => g.Visibility.isVisible(meId, uid), false)) continue;
          const t = tn('Units', u.type, 'UnitType');
          const stats = g.GameInfo.Unit_Stats ? g.GameInfo.Unit_Stats.lookup(t) : null;
          foreignUnits.push({ id: h.idOf(u.id), type: t, x, y, owner: h.met(me, meId, u.owner) ? u.owner : 'unmet',
            ownerKind: h.ownerKind(me, meId, u.owner), combat: stats ? stats.Combat : null, ranged: stats && stats.RangedCombat ? stats.RangedCombat : null });
        }
      }
    }
    const independents = [];
    for (let id = 0; id < 64; id++) {
      const p = h.safe(() => g.Players.get(id), null);
      if (p && (p.isIndependent || p.isMinor) && h.met(me, meId, id)) {
        const fc = foreignCities.find(c => c.owner === id);
        const pos = fc ? { x: fc.x, y: fc.y } : independentAt[id];
        independents.push({
          id, kind: p.isMinor ? 'city-state' : 'independent',
          name: h.safe(() => h.text(g.Game.IndependentPowers.independentName(id)), null),
          relation: p.isIndependent ? h.enumName(g.IndependentRelationship, h.safe(() => g.Game.IndependentPowers.getIndependentRelationship(id, meId), null)) : null,
          ...(pos || {}),
        });
      }
    }
    const resources = {
      unassigned: h.safe(() => me.Resources.getCountResourcesToAssign(), 0),
      owned: (h.safe(() => me.Resources.getResources(), []) || []).map(r => ({
        type: tn('Resources', r.uniqueResource.resource, 'ResourceType'),
      })),
    };
    const settle = [];
    const seenKeys = new Set();
    if (me.AI && typeof me.AI.getBestSettleLocationsForSettler === 'function') {
      const anchors = [...units.filter(u => u.type === 'UNIT_FOUNDER' || u.type === 'UNIT_SETTLER'), ...cities];
      for (const a of anchors) {
        for (const s of h.safe(() => me.AI.getBestSettleLocationsForSettler(8, { x: a.x, y: a.y }), []) || []) {
          const key = `${s.location.x},${s.location.y}`;
          if (seenKeys.has(key) || map.getRevealedState(meId, s.location.x, s.location.y) === R.HIDDEN) continue;
          seenKeys.add(key);
          settle.push({ x: s.location.x, y: s.location.y, factors: (s.factors || []).map(f => `${f.positive ? '+' : '-'}${h.text(f.description || f.title)}`) });
        }
      }
    }
    const names = Object.fromEntries(Object.entries(nameKeys).map(([t, k]) => [t, h.text(k)]));
    return {
      meta: { turn: g.Game.turn, age: ageType, localPlayerId: meId, grid: { width: w, height: ht } },
      cities, units, players, foreign: { units: foreignUnits, cities: foreignCities },
      independents, resources,
      map: { columns: ['x', 'y', 'seen', 'terrain', 'feature', 'resource', 'owner', 'yields'], yieldOrder: h.yieldTypes, naturalWonders, volcanoes, discoveries, plots },
      settle, resourceClasses, names,
    };
  },

  research(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const unlocksFor = nodeType => {
      if (!g.GameInfo.ProgressionTreeNodeUnlocks) return [];
      return g.GameInfo.ProgressionTreeNodeUnlocks
        .filter(u => u.ProgressionTreeNodeType === nodeType)
        .map(u => u.TargetType || u.UnlockType || String(u.Kind || '')).filter(Boolean).slice(0, 6);
    };
    const packTree = (lib, treeType) => {
      const S = g.ProgressionTreeNodeState;
      const cur = h.safe(() => lib.getResearching(), null);
      const target = h.safe(() => lib.getTargetNode(), null);
      const tree = h.safe(() => g.Game.ProgressionTrees.getTree(meId, treeType), null);
      const available = [];
      const completed = [];
      if (tree && Array.isArray(tree.nodes)) {
        for (const n of tree.nodes) {
          const nt = h.typeName('ProgressionTreeNodes', n.nodeType, 'ProgressionTreeNodeType');
          const def = h.safe(() => g.GameInfo.ProgressionTreeNodes.lookup(n.nodeType), null);
          const name = h.text(def && def.Name ? def.Name : nt);
          if (n.state === S.NODE_STATE_OPEN || n.state === S.NODE_STATE_IN_PROGRESS) {
            available.push({
              node: nt, name, state: n.state === S.NODE_STATE_IN_PROGRESS ? 'in_progress' : 'open',
              progress: n.progress ?? 0,
              cost: h.safe(() => lib.getNodeCost(n.nodeType), null),
              turns: h.safe(() => lib.getTurnsForNode(n.nodeType), null),
              unlocks: unlocksFor(nt),
            });
          } else if (n.state === S.NODE_STATE_UNLOCKED || n.state === S.NODE_STATE_FULLY_UNLOCKED) {
            completed.push(name);
          }
        }
      }
      const curType = cur && cur.type !== undefined && cur.type !== -1 ? h.typeName('ProgressionTreeNodes', cur.type, 'ProgressionTreeNodeType') : null;
      const targetType = target !== null && target !== undefined && target !== -1 ? h.typeName('ProgressionTreeNodes', target, 'ProgressionTreeNodeType') : null;
      return {
        current: curType ? {
          node: curType,
          name: h.text(h.safe(() => g.GameInfo.ProgressionTreeNodes.lookup(cur.type).Name, curType)),
          progress: cur.progress ?? 0,
          cost: h.safe(() => lib.getNodeCost(cur.type), null),
          turnsLeft: h.safe(() => lib.getTurnsLeft(), null),
        } : null,
        target: targetType ? { node: targetType, name: h.text(h.safe(() => g.GameInfo.ProgressionTreeNodes.lookup(target).Name, targetType)) } : null,
        available,
        completedCount: completed.length,
      };
    };
    return {
      tech: packTree(me.Techs, h.safe(() => me.Techs.getTreeType(), null)),
      civic: packTree(me.Culture, h.safe(() => me.Culture.getActiveTree(), null)),
      government: h.typeName('Governments', h.safe(() => me.Culture.getGovernmentType(), null), 'GovernmentType'),
    };
  },

  policies(g) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const T = g.CultureSlotTypes;
    const unpack = list => (list || []).map(k => {
      const t = h.typeName('Traditions', k, 'TraditionType');
      const row = h.safe(() => g.GameInfo.Traditions.lookup(k), null);
      return { type: t, name: h.text(row && row.Name ? row.Name : t), description: h.text(row && row.Description ? row.Description : '') };
    });
    const slotInfo = slotType => ({
      slots: h.safe(() => me.Culture.getNumCultureSlots(slotType), 0),
      active: unpack(h.safe(() => me.Culture.getActiveTraditions(slotType), [])),
      unlocked: unpack(h.safe(() => me.Culture.getUnlockedTraditions(slotType), [])),
    });
    const govType = h.typeName('Governments', h.safe(() => me.Culture.getGovernmentType(), null), 'GovernmentType');
    const availableGovernments = [];
    if (g.GameInfo.Governments) {
      g.GameInfo.Governments.forEach(row => {
        availableGovernments.push({
          type: row.GovernmentType,
          name: h.text(row.Name || row.GovernmentType),
          current: row.GovernmentType === govType,
        });
      });
    }
    return {
      government: govType,
      governmentName: h.text(h.safe(() => g.GameInfo.Governments.lookup(govType).Name, govType)),
      policy: slotInfo(T.POLICY_CULTURE_SLOT),
      tradition: slotInfo(T.TRADITION_CULTURE_SLOT),
      crisis: slotInfo(T.CRISIS_CULTURE_SLOT),
      canSwapNow: h.safe(() => Boolean(me.Culture.canSwapCultureSlot(T.TRADITION_CULTURE_SLOT)), null),
      swapCost: h.safe(() => me.Happiness.getTraditionSlotSwapCost(), null),
      availableGovernments,
    };
  },

  diplomacy(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const players = h.safe(() => g.Players.getAliveMajorIds(), []).filter(id => h.met(me, meId, id)).map(id => {
      const p = g.Players.get(id);
      const rel = h.safe(() => me.Diplomacy.getRelationshipEnum(id), null);
      const warCheck = h.safe(() => me.Diplomacy.canDeclareWarOn(id), null);
      const peaceCheck = h.safe(() => me.Diplomacy.canMakePeaceWith(id, false), null);
      return {
        id,
        name: h.text(p.name),
        leader: h.typeName('Leaders', p.leaderType, 'LeaderType'),
        leaderName: h.text(h.safe(() => g.GameInfo.Leaders.lookup(p.leaderType).Name, p.name)),
        civilization: h.typeName('Civilizations', p.civilizationType, 'CivilizationType'),
        atWar: h.safe(() => Boolean(me.Diplomacy.isAtWarWith(id)), false),
        allied: h.safe(() => Boolean(me.Diplomacy.hasAllied(id)), false),
        relationship: h.enumName(g.DiplomacyPlayerRelationships, rel),
        relationshipLevel: h.safe(() => me.Diplomacy.getRelationshipLevel(id), null),
        canDeclareWar: Boolean(warCheck && warCheck.Success),
        canMakePeace: Boolean(peaceCheck && peaceCheck.Success),
      };
    });

    const events = (h.safe(() => g.Game.Diplomacy.getPlayerEvents(meId), []) || [])
      .filter(e => !e.hidden && (e.initialPlayer === meId || e.targetPlayer === meId))
      .map(e => ({
        id: h.idOf(e.uniqueID ?? e.id),
        action: e.actionTypeName,
        name: h.text(e.name) || h.text(e.description) || e.actionTypeName,
        from: e.initialPlayer,
        to: e.targetPlayer,
        progress: e.progressScore,
        completion: e.completionScore,
        startedTurn: e.gameTurnStart,
      }));

    const deals = (h.safe(() => g.Game.DiplomacyDeals.getDealIds(meId), []) || []).map(did => ({ id: did }));

    const T = g.DiplomacyActionTargetTypes;
    const G = g.DiplomacyActionGroups;
    const availableActions = [];
    if (T && G && g.Game.Diplomacy && typeof g.Game.Diplomacy.getProjectDataForUI === 'function') {
      const projects = h.safe(() => g.Game.Diplomacy.getProjectDataForUI(meId, -1, T.NO_DIPLOMACY_TARGET, G.NO_DIPLOMACY_ACTION_GROUP, -1, T.NO_DIPLOMACY_TARGET), []) || [];
      for (const proj of projects) {
        const targets = (proj.targetList1 || []).filter(t => h.met(me, meId, t.targetID))
          .map(t => ({ targetId: t.targetID, cost: t.costYieldD }));
        if (!targets.length) continue;
        availableActions.push({
          action: proj.actionTypeName,
          name: h.text(proj.actionDisplayName) || h.text(h.safe(() => g.GameInfo.DiplomacyActions.lookup(proj.actionTypeName).Name, '')) || proj.actionTypeName,
          group: (h.enumName(G, proj.actionGroup) || '').replace('DIPLOMACY_ACTION_GROUP_', ''),
          targets,
        });
      }
    }

    const independents = [];
    for (let id = 0; id < 64; id++) {
      const p = h.safe(() => g.Players.get(id), null);
      if (!p || (!p.isIndependent && !p.isMinor) || !h.met(me, meId, id)) continue;
      const suz = h.safe(() => p.Influence.getSuzerain(), -1);
      const befriending = (h.safe(() => g.Game.Diplomacy.getPlayerEvents(id), []) || [])
        .filter(e => e.actionTypeName === 'DIPLOMACY_ACTION_GIVE_INFLUENCE_TOKEN' && !e.hidden)
        .map(e => ({ by: e.initialPlayer === meId || h.met(me, meId, e.initialPlayer) ? e.initialPlayer : 'unmet', progress: e.progressScore, completion: e.completionScore }));
      independents.push({
        id,
        kind: p.isMinor ? 'city-state' : 'independent',
        name: h.safe(() => h.text(g.Game.IndependentPowers.independentName(id)), h.text(p.name)),
        relation: p.isIndependent ? h.enumName(g.IndependentRelationship, h.safe(() => g.Game.IndependentPowers.getIndependentRelationship(id, meId), null)) : null,
        suzerain: suz === -1 ? null : (suz === meId || h.met(me, meId, suz) ? suz : 'unmet'),
        canBefriend: h.safe(() => Boolean(p.Influence.canBeBefriended), null),
        befriending,
      });
    }

    return {
      influence: h.safe(() => me.DiplomacyTreasury.diplomacyBalance, null),
      influencePerTurn: h.safe(() => me.Stats.getNetYield(g.YieldTypes ? g.YieldTypes.YIELD_DIPLOMACY : 6), null),
      players,
      events,
      deals,
      availableActions,
      independents,
    };
  },

  resourcesAndTrade(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const owned = (h.safe(() => me.Resources.getResources(), []) || []).map(r => {
      const resType = h.typeName('Resources', r.uniqueResource.resource, 'ResourceType');
      const row = h.safe(() => g.GameInfo.Resources.lookup(r.uniqueResource.resource), null);
      const pos = r.isOffMap ? null : h.safe(() => h.locFromIndex(r.value), null);
      return {
        resourceIndex: r.value,
        type: resType,
        name: h.text(row && row.Name ? row.Name : resType),
        class: row ? row.ResourceClassType : null,
        isOffMap: Boolean(r.isOffMap),
        ...(pos || {}),
      };
    });
    const cities = (h.safe(() => me.Cities.getCities(), []) || []).map(c => ({
      id: h.idOf(c.id),
      name: h.text(c.name),
      cap: h.safe(() => c.Resources.getAssignedResourcesCap(), 0),
      assigned: (h.safe(() => c.Resources.getAssignedResources(), []) || []).map(r => ({
        resourceIndex: r.value,
        type: h.typeName('Resources', r.uniqueResource.resource, 'ResourceType'),
        name: h.text(h.safe(() => g.GameInfo.Resources.lookup(r.uniqueResource.resource).Name, '')),
      })),
    }));
    const merchants = (h.safe(() => me.Units.getUnitIds(), []) || [])
      .map(id => h.safe(() => g.Units.get(id), null))
      .filter(u => u && h.safe(() => Boolean(g.GameInfo.Units.lookup(u.type).MakeTradeRoute), false))
      .map(u => ({ id: h.idOf(u.id), x: u.location.x, y: u.location.y, moves: h.safe(() => u.Movement.movementMovesRemaining, 0) }));
    const possibleRoutes = [];
    for (const tr of (h.safe(() => me.Trade.projectPossibleTradeRoutes(), []) || []).slice(0, 40)) {
      const tc = tr.targetCityId ? h.safe(() => g.Cities.get(tr.targetCityId), null) : tr.city;
      if (!tc) continue;
      if (tc.owner !== meId && !h.met(me, meId, tc.owner)) continue;
      if (!h.safe(() => h.isRevealed(meId, tc.location.x, tc.location.y), false)) continue;
      const imports = (tr.importPayloads || [])
        .map(r => h.text(h.safe(() => g.GameInfo.Resources.lookup(r.uniqueResource.resource).Name, '')))
        .filter(Boolean);
      possibleRoutes.push({
        cityName: h.text(tc.name),
        x: tc.location.x,
        y: tc.location.y,
        owner: tc.owner,
        status: tr.status ?? null,
        imports,
      });
      if (possibleRoutes.length >= 20) break;
    }
    return {
      unassigned: h.safe(() => me.Resources.getCountResourcesToAssign(), 0),
      owned,
      cities,
      merchants,
      possibleRoutes,
    };
  },

  notifications(g) {
    const h = makeHelpers(g);
    const { meId, map, R } = h.requireInGame();
    const list = (h.safe(() => g.Game.Notifications.getIdsForPlayer(meId), []) || []).slice(0, 30).map(id => {
      const nTypeVal = h.safe(() => g.Game.Notifications.getType(id), null);
      const nType = h.typeName('Notifications', nTypeVal, 'NotificationType') || String(nTypeVal ?? '');
      const loc = h.safe(() => g.Game.Notifications.find(id).Location, null);
      const out = {
        id: h.idOf(id),
        type: nType,
        title: h.text(h.safe(() => g.Game.Notifications.getMessage(id), '')),
        summary: h.text(h.safe(() => g.Game.Notifications.getSummary(id), '')),
        blocksTurn: h.safe(() => Boolean(g.Game.Notifications.getBlocksTurnAdvancement(id)), false),
      };
      if (loc && loc.x >= 0 && map.getRevealedState(meId, loc.x, loc.y) !== R.HIDDEN) {
        out.x = loc.x;
        out.y = loc.y;
      }
      return out;
    });
    return { notifications: list };
  },

  victoryAndLegacy(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const ageType = h.typeName('Ages', h.safe(() => g.Game.age, null), 'AgeType');
    const metPlayers = h.safe(() => g.Players.getAliveMajorIds(), []).filter(id => h.met(me, meId, id));
    const legacyPaths = [];
    if (g.GameInfo.LegacyPaths) {
      g.GameInfo.LegacyPaths.filter(d => d.Age === ageType).forEach(d => {
        const ms = g.GameInfo.AgeProgressionMilestones
          ? g.GameInfo.AgeProgressionMilestones.filter(m => m.LegacyPathType === d.LegacyPathType).map(m => m.RequiredPathPoints)
          : [];
        const rivals = {};
        for (const pid of metPlayers) {
          const rp = g.Players.get(pid);
          rivals[h.text(h.safe(() => g.GameInfo.Leaders.lookup(rp.leaderType).Name, rp.name))] = h.safe(() => rp.LegacyPaths.getScore(d.LegacyPathType), null);
        }
        legacyPaths.push({
          path: d.LegacyPathType,
          name: h.text(d.Name || d.LegacyPathType),
          score: h.safe(() => me.LegacyPaths.getScore(d.LegacyPathType), 0),
          max: ms.length ? Math.max(...ms) : null,
          milestones: ms,
          rivals,
        });
      });
    }
    const victories = (h.safe(() => g.Game.VictoryManager.getVictories(), []) || []).map(v => ({
      type: v.VictoryType || String(v),
      name: h.text(v.Name || v.VictoryType || ''),
    }));
    return {
      age: ageType,
      agePoints: h.safe(() => g.Game.AgeProgressManager.getCurrentAgeProgressionPoints(), null),
      ageMax: h.safe(() => g.Game.AgeProgressManager.getMaxAgeProgressionPoints(), null),
      isFinalAge: h.safe(() => Boolean(g.Game.AgeProgressManager.isFinalAge), false),
      canTransitionToNextAge: h.safe(() => Boolean(g.Game.AgeProgressManager.isAgeOver) && Boolean(g.Game.AgeProgressManager.canTransitionToNextAge(meId)), false),
      legacyPaths,
      victories,
    };
  },

  pendingChoices(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const filterKind = args.kind || null;
    const want = k => !filterKind || filterKind === k;
    const out = {};

    if (want('narrative')) {
      const choices = [];
      let storyId = null;
      if (g.document) {
        const root = g.document.querySelector('small-narrative-event') || g.document.querySelector('screen-narrative-event');
        if (root) {
          storyId = (root.component && root.component.targetStoryId) || (root._component && root._component.targetStoryId) || null;
          const btns = Array.from(g.document.querySelectorAll('fxs-reward-button'));
          btns.forEach((b, i) => {
            choices.push({
              index: i,
              key: b.getAttribute('small-narrative-choice-key') || b.getAttribute('narrative-choice-key'),
              mainText: h.plain(b.getAttribute('main-text') || b.textContent),
              reward: h.plain(b.getAttribute('reward')),
            });
          });
        }
      }
      const pendingMet = h.safe(() => me.Stories.getFirstPendingMetId(), null);
      const pendingDisc = h.safe(() => me.Stories.getFirstPendingDiscoveryLastMetID(), null);
      if (choices.length || pendingMet || pendingDisc) {
        out.narrative = { storyId, choices, pendingMetStoryId: pendingMet, pendingDiscoveryStoryId: pendingDisc };
      }
    }

    if (want('first_meet')) {
      const meets = [];
      for (const id of h.safe(() => g.Game.Notifications.getIdsForPlayer(meId), []) || []) {
        const n = h.safe(() => g.Game.Notifications.find(id), null);
        const nt = n ? h.typeName('Notifications', n.Type, 'NotificationType') : null;
        if (nt === 'NOTIFICATION_PLAYER_MET') {
          const FM = g.DiplomacyPlayerFirstMeets || {};
          const opts = ['FRIENDLY', 'NEUTRAL', 'UNFRIENDLY'].map(k => {
            const enumKey = `PLAYER_REALATIONSHIP_FIRSTMEET_${k}`;
            const altKey = `PLAYER_RELATIONSHIP_FIRSTMEET_${k}`;
            const val = FM[enumKey] ?? FM[altKey] ?? null;
            const info = val !== null ? h.safe(() => g.Game.Diplomacy.getFirstMeetResponseCostAndRelDelta(val, meId), null) : null;
            return { option: k.toLowerCase(), cost: info ? info.cost : null, delta: info ? info.delta : null };
          });
          meets.push({ notificationId: h.idOf(id), playerId: n.PlayerID ?? n.OtherPlayer ?? null, options: opts });
        }
      }
      if (meets.length) out.first_meet = meets;
    }

    const listTableChoices = (table, field, opType, buildArgs) => {
      const items = [];
      if (!g.GameInfo[table] || !opType) return items;
      g.GameInfo[table].forEach(row => {
        const ok = h.safe(() => g.Game.PlayerOperations.canStart(meId, opType, buildArgs(row), false).Success, false);
        if (ok) items.push({ key: row[field], name: h.text(row.Name || row[field]), description: h.text(row.Description || '') });
      });
      return items;
    };

    if (want('celebration')) {
      const list = listTableChoices('GoldenAges', 'GoldenAgeType', g.PlayerOperationTypes && g.PlayerOperationTypes.CHOOSE_GOLDEN_AGE, r => ({ GoldenAgeType: h.hashOf(r.GoldenAgeType) }));
      if (list.length) out.celebration = list;
    }
    if (want('government')) {
      const list = listTableChoices('Governments', 'GovernmentType', g.PlayerOperationTypes && g.PlayerOperationTypes.CHANGE_GOVERNMENT, r => ({ GovernmentType: r.$index, Action: g.PlayerOperationParameters ? g.PlayerOperationParameters.Activate : 1 }));
      if (list.length) out.government = list;
    }
    if (want('pantheon')) {
      const list = [];
      const opType = g.PlayerOperationTypes && g.PlayerOperationTypes.FOUND_PANTHEON;
      if (g.GameInfo.Beliefs && opType) {
        g.GameInfo.Beliefs.forEach(r => {
          if (r.BeliefClassType !== 'BELIEF_CLASS_PANTHEON') return;
          const ok = h.safe(() => g.Game.PlayerOperations.canStart(meId, opType, { BeliefType: r.$hash ?? h.hashOf(r.BeliefType) }, false).Success, false);
          if (ok) list.push({ key: r.BeliefType, name: h.text(r.Name || r.BeliefType), description: h.text(r.Description || '') });
        });
      }
      if (list.length) out.pantheon = list;
    }
    if (want('religion')) {
      const list = listTableChoices('Religions', 'ReligionType', g.PlayerOperationTypes && g.PlayerOperationTypes.FOUND_RELIGION, r => ({ ReligionType: h.hashOf(r.ReligionType) }));
      if (list.length) out.religion = list;
    }
    if (want('belief')) {
      const list = listTableChoices('Beliefs', 'BeliefType', g.PlayerOperationTypes && g.PlayerOperationTypes.ADD_BELIEF, r => ({ BeliefType: h.hashOf(r.BeliefType) }));
      if (list.length) out.belief = list;
    }
    if (want('attribute')) {
      const wildcard = h.safe(() => me.Identity.getWildcardPoints(), 0);
      const list = listTableChoices('ProgressionTreeNodes', 'ProgressionTreeNodeType', g.PlayerOperationTypes && g.PlayerOperationTypes.BUY_ATTRIBUTE_TREE_NODE, r => ({ ProgressionTreeNodeType: r.$index }));
      if (wildcard > 0 || list.length) out.attribute = { wildcardPoints: wildcard, options: list.slice(0, 20) };
    }
    if (want('city_state_bonus')) {
      const other = h.safe(() => g.Game.CityStates.getCityStateBonusToSelect(meId), null);
      if (other !== null && other >= 0) {
        const list = listTableChoices('CityStateBonuses', 'CityStateBonusType', g.PlayerOperationTypes && g.PlayerOperationTypes.CHOOSE_CITY_STATE_BONUS, r => ({ OtherPlayer: other, CityStateBonusType: h.hashOf(r.CityStateBonusType) }));
        if (list.length) out.city_state_bonus = { cityStatePlayerId: other, options: list };
      }
    }
    if (want('captured_city')) {
      const hasCaptureNotif = (h.safe(() => g.Game.Notifications.getIdsForPlayer(meId), []) || []).some(id => {
        const nt = h.safe(() => g.Game.Notifications.getTypeName(g.Game.Notifications.getType(id)), '');
        return /CITY_CAPTURE|CAPTURE_CITY/i.test(String(nt));
      });
      if (hasCaptureNotif) {
        const captured = [];
        for (const c of h.safe(() => me.Cities.getCities(), []) || []) {
          const canDestroy = h.safe(() => g.Game.CityCommands.canStart(c.id, g.CityCommandTypes.DESTROY, { Directive: 2 }, false).Success, false);
          if (canDestroy) captured.push({ cityId: h.idOf(c.id), name: h.text(c.name) });
        }
        if (captured.length) out.captured_city = captured;
      }
    }
    if (want('age_transition')) {
      const canFinish = h.safe(() => g.Game.PlayerOperations.canStart(meId, g.PlayerOperationTypes.SET_AGE_TRANSITION_DATA, { Finished: true }, false).Success, false);
      const civs = g.PlayerOperationTypes && g.PlayerOperationTypes.CHOOSE_AGE_CIVILIZATION !== undefined
        ? listTableChoices('Civilizations', 'CivilizationType', g.PlayerOperationTypes.CHOOSE_AGE_CIVILIZATION, r => ({ CivilizationType: h.hashOf(r.CivilizationType) }))
        : [];
      if (canFinish || civs.length) out.age_transition = { canFinish, civs };
    }

    return out;
  },

  turnSnapshot(g) {
    const h = makeHelpers(g);
    const { meId, me, map, R } = h.requireInGame();
    const w = map.getGridWidth();
    const ht = map.getGridHeight();
    let revealed = 0;
    for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) if (map.getRevealedState(meId, x, y) !== R.HIDDEN) revealed++;
    const cities = (h.safe(() => me.Cities.getCities(), []) || []).map(c => {
      const q = c.BuildQueue && h.safe(() => c.BuildQueue.getQueue(), [])[0];
      const qType = q ? (q.constructibleType !== undefined && q.constructibleType !== -1 ? h.typeName('Constructibles', q.constructibleType, 'ConstructibleType') : h.typeName('Units', q.unitType, 'UnitType')) : null;
      return {
        id: h.idOf(c.id), name: h.text(c.name), population: c.population, isTown: Boolean(c.isTown),
        producing: qType,
        producingName: qType ? h.text(h.safe(() => g.GameInfo.Constructibles.lookup(qType)?.Name ?? g.GameInfo.Units.lookup(qType)?.Name, qType)) : null,
      };
    });
    const units = (h.safe(() => me.Units.getUnitIds(), []) || []).map(id => h.safe(() => g.Units.get(id), null)).filter(Boolean).map(u => {
      const t = h.typeName('Units', u.type, 'UnitType');
      return {
        id: h.idOf(u.id), type: t, name: h.text(h.safe(() => g.GameInfo.Units.lookup(u.type).Name, t)),
        x: u.location.x, y: u.location.y,
        hp: h.safe(() => u.Health.maxDamage - u.Health.damage, 100),
      };
    });
    const curTech = h.safe(() => me.Techs.getResearching(), null);
    const curCivic = h.safe(() => me.Culture.getResearching(), null);
    const players = h.safe(() => g.Players.getAliveMajorIds(), []).filter(id => h.met(me, meId, id)).map(id => ({
      id, name: h.text(g.Players.get(id).name),
      atWar: h.safe(() => Boolean(me.Diplomacy.isAtWarWith(id)), false),
    }));
    const ageType = h.typeName('Ages', h.safe(() => g.Game.age, null), 'AgeType');
    const legacyScores = {};
    if (g.GameInfo.LegacyPaths) {
      g.GameInfo.LegacyPaths.filter(d => d.Age === ageType).forEach(d => {
        legacyScores[d.LegacyPathType] = h.safe(() => me.LegacyPaths.getScore(d.LegacyPathType), 0);
      });
    }
    const mapConf = h.safe(() => g.Configuration.getMap(), {}) || {};
    return {
      turn: g.Game.turn,
      age: ageType,
      leader: h.typeName('Leaders', me.leaderType, 'LeaderType'),
      civilization: h.typeName('Civilizations', me.civilizationType, 'CivilizationType'),
      mapSeed: mapConf.mapSeed ?? null,
      gold: h.safe(() => me.Treasury.goldBalance, null),
      influence: h.safe(() => me.DiplomacyTreasury.diplomacyBalance, null),
      netYields: h.yieldMap(i => me.Stats.getNetYield(i)),
      settlements: h.safe(() => me.Stats.numSettlements, cities.length),
      settlementCap: h.safe(() => me.Stats.settlementCap, null),
      tech: curTech && curTech.type !== -1 ? h.typeName('ProgressionTreeNodes', curTech.type, 'ProgressionTreeNodeType') : null,
      civic: curCivic && curCivic.type !== -1 ? h.typeName('ProgressionTreeNodes', curCivic.type, 'ProgressionTreeNodeType') : null,
      agePoints: h.safe(() => g.Game.AgeProgressManager.getCurrentAgeProgressionPoints(), null),
      ageMax: h.safe(() => g.Game.AgeProgressManager.getMaxAgeProgressionPoints(), null),
      exploredPct: w * ht ? Math.round((revealed / (w * ht)) * 100) : 0,
      cities,
      units,
      players,
      legacyScores,
      blockers: h.getEndTurnBlockers(meId, me),
    };
  },

  screenState(g) {
    const h = makeHelpers(g);
    const inGame = h.safe(() => (g.UI && typeof g.UI.isInGame === 'function' ? Boolean(g.UI.isInGame()) : false), false);
    if (!g.document) return { inGame, screenStack: [], overlays: [] };
    const screenStack = h.safe(() => {
      const ignore = new Set(['UNIT-FLAG', 'ARMY-COMMANDER-FLAG', 'CITY-BANNER', 'DIV', 'PLOT-ICON', 'DISTRICT-HEALTH-BAR']);
      const tags = Array.from(g.document.querySelectorAll('.fullscreen > *'))
        .map(e => e.tagName)
        .filter(t => !ignore.has(t));
      return [...new Set(tags)];
    }, []);
    const tags = ['screen-dialog-box', 'small-narrative-event', 'screen-narrative-event', 'screen-tech-civic-complete', 'tutorial-callout', 'screen-civilopedia', 'screen-great-works'];
    const overlays = tags.filter(t => Boolean(g.document.querySelector(t)));
    return { inGame, screenStack, overlays };
  },
};
