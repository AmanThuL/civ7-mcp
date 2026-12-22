// Strictly read-only what-if queries for Civ VII 1.5.1.
// No imports (concatenated with globals.js before injection into Cohtml V8).
// Never call any mutating game API in this file.

export const QUERY_HANDLERS = {
  reachable(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const { cid } = h.ownUnit(me, args.unit);
    const plots = (g.Units.getReachableMovement(cid) || []).map(h.locFromIndex);
    return { unit: args.unit, plots };
  },

  path(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const x = h.num(args.x, 'x');
    const y = h.num(args.y, 'y');
    h.needRevealed(meId, x, y);
    const { cid } = h.ownUnit(me, args.unit);
    const p = g.Units.getPathTo(cid, { x, y }) || {};
    return {
      unit: args.unit,
      to: { x, y },
      steps: (p.plots || []).map((i, n) => ({ ...h.locFromIndex(i), turn: p.turns ? p.turns[n] : null })),
      obstacles: (p.obstacles || []).map(h.locFromIndex),
    };
  },

  combat(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const x = h.num(args.x, 'x');
    const y = h.num(args.y, 'y');
    h.needVisible(meId, x, y);
    const { cid, unit } = h.ownUnit(me, args.unit);
    const def = h.safe(() => g.GameInfo.Units.lookup(unit.type), null);
    const stats = def && g.GameInfo.Unit_Stats ? g.GameInfo.Unit_Stats.lookup(def.UnitType) : null;
    const ranged = Boolean(stats && stats.RangedCombat > 0);
    const token = g.Game.Combat.simulateAttackAsync(cid, {
      Location: { x, y }, X: x, Y: y,
      CombatType: ranged ? g.CombatTypes.COMBAT_RANGED : g.CombatTypes.NO_COMBAT,
    });
    const same = (a, b) => a && b && a.owner === b.owner && a.id === b.id && a.type === b.type;
    return new Promise((resolve, reject) => {
      const handler = r => {
        if (!same(r && r.QueryToken, token)) return;
        done();
        if (!r.Attacker || !r.Defender) return reject(new Error('Target plot cannot be attacked by this unit'));
        const side = s => ({
          strength: s.CombatStrength,
          modifier: s.StrengthModifier,
          damageTaken: s.DamageTo,
          maxHp: s.MaxHitPoints ?? null,
        });
        resolve({ unit: args.unit, target: { x, y }, ranged, attacker: side(r.Attacker), defender: side(r.Defender) });
      };
      const timer = setTimeout(() => { done(); reject(new Error('Combat simulation timed out (3000ms)')); }, 3000);
      const done = () => { clearTimeout(timer); g.engine.off('SimulateCombatResult', handler); };
      g.engine.on('SimulateCombatResult', handler);
    });
  },

  placements(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const top = Math.min(Math.max(Number(args.top ?? 3) || 3, 1), 10);
    const c = h.ownCity(me, args.city);
    const result = c.Yields.calculateAllBuildingsPlacements();
    return (result.buildings || [])
      .filter(b => b.placements && b.placements.length)
      .map(b => {
        const item = h.typeName('Constructibles', b.constructibleType, 'ConstructibleType');
        return {
          constructible: item,
          name: h.text(h.safe(() => g.GameInfo.Constructibles.lookup(item).Name, item)),
          best: b.placements.map(p => ({
            ...h.locFromIndex(p.plotID),
            total: p.yieldChanges.reduce((a, v) => a + v, 0),
            yields: Object.fromEntries(p.yieldChanges.map((v, i) => [h.yieldTypes[i], v]).filter(([, v]) => v)),
          })).sort((a, b2) => b2.total - a.total).slice(0, top),
        };
      });
  },

  settle(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me, map, R } = h.requireInGame();
    const count = Math.min(Math.max(Number(args.count ?? 6) || 6, 1), 12);
    const anchors = [];
    if (Number.isInteger(args.x) && Number.isInteger(args.y)) {
      h.needRevealed(meId, args.x, args.y);
      anchors.push({ x: args.x, y: args.y });
    } else {
      for (const id of h.safe(() => me.Units.getUnitIds(), []) || []) {
        const u = h.safe(() => g.Units.get(id), null);
        if (!u) continue;
        const ut = h.typeName('Units', u.type, 'UnitType');
        if (ut === 'UNIT_FOUNDER' || ut === 'UNIT_SETTLER') anchors.push({ x: u.location.x, y: u.location.y });
      }
      for (const c of h.safe(() => me.Cities.getCities(), []) || []) {
        anchors.push({ x: c.location.x, y: c.location.y });
      }
    }
    const seenKeys = new Set();
    const out = [];
    for (const a of anchors) {
      for (const s of h.safe(() => me.AI.getBestSettleLocationsForSettler(count, a), []) || []) {
        const key = `${s.location.x},${s.location.y}`;
        if (seenKeys.has(key) || map.getRevealedState(meId, s.location.x, s.location.y) === R.HIDDEN) continue;
        seenKeys.add(key);
        out.push({
          x: s.location.x,
          y: s.location.y,
          factors: (s.factors || []).map(f => `${f.positive ? '+' : '-'}${h.text(f.description || f.title)}`),
        });
      }
    }
    return out;
  },

  plot(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me, map } = h.requireInGame();
    const x = h.num(args.x, 'x');
    const y = h.num(args.y, 'y');
    h.needRevealed(meId, x, y);
    const visible = h.isVisible(meId, x, y);
    const ownerId = map.getOwner(x, y);
    const units = visible ? (h.safe(() => g.MapUnits.getUnits(x, y), []) || [])
      .map(id => h.safe(() => g.Units.get(id), null))
      .filter(u => u && (u.owner === meId || h.safe(() => g.Visibility.isVisible(meId, u.id), false)))
      .map(u => {
        const ut = h.typeName('Units', u.type, 'UnitType');
        return {
          id: h.idOf(u.id),
          owner: u.owner === meId || h.met(me, meId, u.owner) ? u.owner : 'unmet',
          ownerKind: h.ownerKind(me, meId, u.owner),
          type: ut,
          name: h.text(h.safe(() => g.GameInfo.Units.lookup(u.type).Name, ut)),
        };
      }) : null;
    return {
      x, y, visible,
      terrain: h.typeName('Terrains', map.getTerrainType(x, y), 'TerrainType'),
      feature: h.typeName('Features', map.getFeatureType(x, y), 'FeatureType'),
      resource: h.typeName('Resources', map.getResourceType(x, y), 'ResourceType'),
      owner: ownerId === meId || ownerId === -1 || h.met(me, meId, ownerId) ? ownerId : 'unmet',
      ownerKind: h.ownerKind(me, meId, ownerId),
      yields: h.plotYieldsObj(x, y, meId),
      constructibles: (h.safe(() => g.MapConstructibles.getHiddenFilteredConstructibles(x, y), []) || [])
        .map(id => h.safe(() => g.Constructibles.getByComponentID(id), null))
        .filter(Boolean)
        .map(c => c.typeName),
      units,
    };
  },

  advisor(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const adv = g.Players.Advisory.get(meId);
    const S = g.AdvisorySubjectTypes;
    const advisors = Object.fromEntries(
      ['MILITARY', 'ECONOMIC', 'SCIENCE', 'CULTURE', 'DIPLOMACY', 'EXPANSION', 'GOVERNMENT', 'RELIGION']
        .map(n => [h.hashOf(`ADVISOR_${n}`), n]),
    );
    const tables = {
      [h.hashOf('UNIT')]: ['Units', 'UnitType'],
      [h.hashOf('CONSTRUCTIBLE')]: ['Constructibles', 'ConstructibleType'],
      [h.hashOf('PROJECT')]: ['Projects', 'ProjectType'],
    };
    const item = r => {
      const [table, field] = tables[r.recommendedClass] || ['ProgressionTreeNodes', 'ProgressionTreeNodeType'];
      const key = h.typeName(table, r.recommendedType, field);
      return {
        item: key,
        name: h.text(h.safe(() => g.GameInfo[table].lookup(r.recommendedType).Name, key)),
        advisors: (r.whichAdvisors || []).map(a => advisors[a] || a),
      };
    };
    const tree = subject => (h.safe(() => adv.getTreeRecommendations({ playerId: meId, subject, maxReturnedEntries: 0 }), []) || []).map(item);
    return {
      tech: tree(S.CHOOSE_TECH),
      civic: tree(S.CHOOSE_CULTURE),
      production: (h.safe(() => me.Cities.getCities(), []) || []).map(c => ({
        city: h.idOf(c.id),
        name: h.text(c.name),
        recommendations: (h.safe(() => adv.getBuildRecommendations({ cityId: c.id, subject: S.PRODUCTION, maxReturnedEntries: 0 }), []) || []).map(item),
      })),
    };
  },

  db(g, args = {}) {
    const h = makeHelpers(g);
    const q = String(args.sql || '').trim().replace(/;\s*$/, '');
    if (!/^select\b/i.test(q) || q.includes(';')) h.fail('db only accepts a single SELECT statement');
    const rows = g.Database.query('gameplay', q);
    if (!rows) h.fail('SQL query failed (check table/column names; unit combat stats are in Unit_Stats)');
    return { rows: rows.slice(0, 200), truncated: rows.length > 200, totalReturned: Math.min(rows.length, 200) };
  },
};
