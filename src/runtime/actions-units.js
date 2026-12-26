// Unit mutation actions for Civ VII 1.5.1.
// No imports (concatenated with globals.js before injection into Cohtml V8).
// Every mutation checks ownUnit() and native canStart() immediately before sendRequest().

export const UNIT_ACTION_HANDLERS = {
  moveUnit(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const { cid, unit } = h.ownUnit(me, args.unit);
    const x = h.num(args.x, 'x');
    const y = h.num(args.y, 'y');
    const allowUnexplored = Boolean(args.allowUnexplored);
    if (!allowUnexplored) h.needRevealed(meId, x, y);

    const mod = allowUnexplored
      ? (g.UnitOperationMoveModifiers && g.UnitOperationMoveModifiers.MOVE_IGNORE_UNEXPLORED_DESTINATION !== undefined
        ? g.UnitOperationMoveModifiers.MOVE_IGNORE_UNEXPLORED_DESTINATION
        : 1)
      : 0;
    const op = g.UnitOperationTypes ? g.UnitOperationTypes.MOVE_TO : 'UNITOPERATION_MOVE_TO';
    const params = { X: x, Y: y, Modifiers: mod };
    const before = { x: unit.location.x, y: unit.location.y, moves: h.safe(() => unit.Movement.movementMovesRemaining, 0) };
    const check = g.Game.UnitOperations.canStart(cid, op, params, false);
    if (!check || !check.Success) {
      return { ok: false, action: 'move_unit', unit: args.unit, from: before, to: { x, y }, reasons: h.failureReasons(check) };
    }
    const sent = g.Game.UnitOperations.sendRequest(cid, op, params);
    const afterUnit = h.safe(() => g.Units.get(cid), unit);
    const after = {
      x: h.safe(() => afterUnit.location.x, before.x),
      y: h.safe(() => afterUnit.location.y, before.y),
      moves: h.safe(() => afterUnit.Movement.movementMovesRemaining, before.moves),
    };
    return { ok: true, sent: Boolean(sent), action: 'move_unit', unit: args.unit, from: before, target: { x, y }, after };
  },

  attackTarget(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const { cid, unit } = h.ownUnit(me, args.unit);
    const x = h.num(args.x, 'x');
    const y = h.num(args.y, 'y');
    h.needVisible(meId, x, y);

    const attackType = String(args.attackType || 'auto').toLowerCase();
    const def = h.safe(() => g.GameInfo.Units.lookup(unit.type), null);
    const stats = def && g.GameInfo.Unit_Stats ? g.GameInfo.Unit_Stats.lookup(def.UnitType) : null;
    const isRangedCapable = Boolean(stats && stats.RangedCombat > 0);

    const attackMod = g.UnitOperationMoveModifiers && g.UnitOperationMoveModifiers.ATTACK !== undefined
      ? g.UnitOperationMoveModifiers.ATTACK
      : 16;

    const candidates = [];
    if (attackType === 'ranged') {
      candidates.push({ kind: 'ranged', op: g.UnitOperationTypes ? g.UnitOperationTypes.RANGE_ATTACK : 'UNITOPERATION_RANGE_ATTACK', params: { X: x, Y: y } });
    } else if (attackType === 'air') {
      candidates.push({ kind: 'air', op: 'UNITOPERATION_AIR_ATTACK', params: { X: x, Y: y } });
    } else if (attackType === 'naval') {
      candidates.push({ kind: 'naval', op: 'UNITOPERATION_NAVAL_ATTACK', params: { X: x, Y: y } });
    } else if (attackType === 'melee') {
      candidates.push({ kind: 'melee', op: g.UnitOperationTypes ? g.UnitOperationTypes.MOVE_TO : 'UNITOPERATION_MOVE_TO', params: { X: x, Y: y, Modifiers: attackMod } });
    } else {
      if (isRangedCapable) {
        candidates.push({ kind: 'ranged', op: g.UnitOperationTypes ? g.UnitOperationTypes.RANGE_ATTACK : 'UNITOPERATION_RANGE_ATTACK', params: { X: x, Y: y } });
      }
      candidates.push({ kind: 'melee', op: g.UnitOperationTypes ? g.UnitOperationTypes.MOVE_TO : 'UNITOPERATION_MOVE_TO', params: { X: x, Y: y, Modifiers: attackMod } });
    }

    let lastReasons = ['No attack operation available'];
    for (const c of candidates) {
      const check = h.safe(() => g.Game.UnitOperations.canStart(cid, c.op, c.params, false), null);
      if (check && check.Success) {
        const sent = g.Game.UnitOperations.sendRequest(cid, c.op, c.params);
        const afterUnit = h.safe(() => g.Units.get(cid), unit);
        return {
          ok: true, sent: Boolean(sent), action: 'attack_target', attackKind: c.kind,
          unit: args.unit, target: { x, y },
          attackerAfter: {
            hp: h.safe(() => afterUnit.Health.maxDamage - afterUnit.Health.damage, null),
            moves: h.safe(() => afterUnit.Movement.movementMovesRemaining, null),
            x: h.safe(() => afterUnit.location.x, null),
            y: h.safe(() => afterUnit.location.y, null),
          },
        };
      }
      lastReasons = h.failureReasons(check);
    }
    return { ok: false, action: 'attack_target', unit: args.unit, target: { x, y }, reasons: lastReasons };
  },

  unitOrder(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const { cid, unit } = h.ownUnit(me, args.unit);
    const action = String(args.action || '').toLowerCase();
    const noTarget = { X: -9999, Y: -9999, UnitAbilityType: -1 };
    const hasTarget = Number.isInteger(args.targetX) && Number.isInteger(args.targetY);

    if (action === 'delete') {
      if (!args.confirm) {
        return { ok: false, action: 'delete', unit: args.unit, reasons: ['Deleting a unit is destructive. Pass confirm=true to proceed.'] };
      }
      const cmd = g.UnitCommandTypes && g.UnitCommandTypes.DELETE !== undefined ? g.UnitCommandTypes.DELETE : 'UNITCOMMAND_DELETE';
      const check = g.Game.UnitCommands.canStart(cid, cmd, noTarget, false);
      if (!check || !check.Success) return { ok: false, action, unit: args.unit, reasons: h.failureReasons(check) };
      g.Game.UnitCommands.sendRequest(cid, cmd, noTarget);
      return { ok: true, action, unit: args.unit, deleted: true };
    }

    if (action === 'make_trade_route') {
      if (!hasTarget) return { ok: false, action, unit: args.unit, reasons: ['targetX and targetY are required for make_trade_route'] };
      const cmd = g.UnitCommandTypes && g.UnitCommandTypes.MAKE_TRADE_ROUTE !== undefined ? g.UnitCommandTypes.MAKE_TRADE_ROUTE : 'UNITCOMMAND_MAKE_TRADE_ROUTE';
      const params = { X: args.targetX, Y: args.targetY };
      const check = g.Game.UnitCommands.canStart(cid, cmd, params, false);
      if (check && check.Success) {
        g.Game.UnitCommands.sendRequest(cid, cmd, params);
        return { ok: true, action, unit: args.unit, status: 'route_started', target: { x: args.targetX, y: args.targetY } };
      }
      // Out of range: try sending the merchant toward the target city (mirrors shipped trade-route-chooser.js).
      const moveOp = g.UnitOperationTypes ? g.UnitOperationTypes.MOVE_TO : 'UNITOPERATION_MOVE_TO';
      const mod = g.UnitOperationMoveModifiers && g.UnitOperationMoveModifiers.MOVE_IGNORE_UNEXPLORED_DESTINATION !== undefined
        ? g.UnitOperationMoveModifiers.MOVE_IGNORE_UNEXPLORED_DESTINATION : 1;
      const moveParams = { X: args.targetX, Y: args.targetY, Modifiers: mod };
      const mCheck = g.Game.UnitOperations.canStart(cid, moveOp, moveParams, false);
      if (mCheck && mCheck.Success) {
        g.Game.UnitOperations.sendRequest(cid, moveOp, moveParams);
        return { ok: true, action, unit: args.unit, status: 'merchant_moving_toward_target', target: { x: args.targetX, y: args.targetY } };
      }
      return { ok: false, action, unit: args.unit, reasons: h.failureReasons(check) };
    }

    const OP_MAP = {
      found_city: { kind: 'op', type: (g.UnitOperationTypes && g.UnitOperationTypes.FOUND_CITY) || 'UNITOPERATION_FOUND_CITY', params: {} },
      skip: { kind: 'op', type: (g.UnitOperationTypes && g.UnitOperationTypes.SKIP_TURN) || 'UNITOPERATION_SKIP_TURN', params: {} },
      fortify: { kind: 'op', type: 'UNITOPERATION_FORTIFY', params: noTarget },
      alert: { kind: 'op', type: 'UNITOPERATION_ALERT', params: noTarget },
      sleep: { kind: 'op', type: 'UNITOPERATION_SLEEP', params: noTarget },
      heal: { kind: 'op', type: 'UNITOPERATION_REST_UNTIL_HEALED', params: noTarget },
      automate_explore: { kind: 'op', type: 'UNITOPERATION_AUTOMATE_EXPLORE', params: noTarget },
      search: { kind: 'op', type: 'UNITOPERATION_EMBED_LOOKOUT', params: noTarget },
      pillage: { kind: 'op', type: 'UNITOPERATION_PILLAGE', params: hasTarget ? { X: args.targetX, Y: args.targetY } : noTarget },
      coastal_raid: { kind: 'op', type: 'UNITOPERATION_COASTAL_RAID', params: hasTarget ? { X: args.targetX, Y: args.targetY } : noTarget },
      repair: { kind: 'op', type: 'UNITOPERATION_REPAIR', params: noTarget },
      disperse_independent: { kind: 'op', type: 'UNITOPERATION_DISPERSE_INDEPENDENT', params: noTarget },
      spread_religion: { kind: 'op', type: 'UNITOPERATION_SPREAD_RELIGION', params: noTarget },
      excavate: { kind: 'op', type: 'UNITOPERATION_EXCAVATE', params: noTarget },
      wake: { kind: 'cmd', type: 'UNITCOMMAND_WAKE', params: noTarget },
      upgrade: { kind: 'cmd', type: 'UNITCOMMAND_UPGRADE', params: noTarget },
      pack_army: { kind: 'cmd', type: 'UNITCOMMAND_PACK_ARMY', params: noTarget },
      unpack_army: { kind: 'cmd', type: 'UNITCOMMAND_UNPACK_ARMY', params: hasTarget ? { X: args.targetX, Y: args.targetY } : noTarget },
      add_to_army: { kind: 'cmd', type: 'UNITCOMMAND_ADD_TO_ARMY', params: hasTarget ? { X: args.targetX, Y: args.targetY } : noTarget },
      remove_from_army: { kind: 'cmd', type: 'UNITCOMMAND_REMOVE_FROM_ARMY', params: hasTarget ? { X: args.targetX, Y: args.targetY } : noTarget },
    };

    const spec = Object.prototype.hasOwnProperty.call(OP_MAP, action) ? OP_MAP[action] : null;
    if (!spec) {
      h.fail(`Unknown unit action "${action}". Allowed: ${Object.keys(OP_MAP).concat(['delete', 'make_trade_route']).join(', ')}`);
    }
    const api = spec.kind === 'cmd' ? g.Game.UnitCommands : g.Game.UnitOperations;
    const check = api.canStart(cid, spec.type, spec.params, false);
    if (!check || !check.Success) {
      return { ok: false, action, unit: args.unit, reasons: h.failureReasons(check) };
    }
    const sent = api.sendRequest(cid, spec.type, spec.params);
    const afterUnit = h.safe(() => g.Units.get(cid), unit);
    return {
      ok: true, sent: Boolean(sent), action, unit: args.unit,
      location: { x: h.safe(() => afterUnit.location.x, null), y: h.safe(() => afterUnit.location.y, null) },
      moves: h.safe(() => afterUnit.Movement.movementMovesRemaining, null),
    };
  },

  promoteUnit(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const { cid } = h.ownUnit(me, args.unit);
    const cmd = g.UnitCommandTypes && g.UnitCommandTypes.PROMOTE !== undefined ? g.UnitCommandTypes.PROMOTE : 'UNITCOMMAND_PROMOTE';

    if (!args.promotionType) {
      const options = [];
      if (g.GameInfo.UnitPromotions) {
        g.GameInfo.UnitPromotions.forEach(p => {
          const disc = p.UnitPromotionDisciplineType || '';
          const params = {
            PromotionType: h.hashOf(p.UnitPromotionType),
            PromotionDisciplineType: disc ? h.hashOf(disc) : -1,
          };
          const ok = h.safe(() => g.Game.UnitCommands.canStart(cid, cmd, params, false).Success, false);
          if (ok) {
            options.push({
              promotionType: p.UnitPromotionType,
              disciplineType: disc,
              name: h.text(p.Name || p.UnitPromotionType),
              description: h.text(p.Description || ''),
            });
          }
        });
      }
      return { ok: true, mode: 'list', unit: args.unit, options };
    }

    const pRow = h.resolveTableItem('UnitPromotions', 'UnitPromotionType', args.promotionType);
    const pType = pRow ? pRow.UnitPromotionType : String(args.promotionType);
    const dType = args.disciplineType || (pRow ? pRow.UnitPromotionDisciplineType : '');
    const params = {
      PromotionType: h.hashOf(pType),
      PromotionDisciplineType: dType ? h.hashOf(dType) : -1,
    };
    const check = g.Game.UnitCommands.canStart(cid, cmd, params, false);
    if (!check || !check.Success) {
      return { ok: false, action: 'promote_unit', unit: args.unit, promotionType: pType, reasons: h.failureReasons(check) };
    }
    g.Game.UnitCommands.sendRequest(cid, cmd, params);
    return { ok: true, action: 'promote_unit', unit: args.unit, promotionType: pType, disciplineType: dType };
  },

  skipRemainingUnits(g) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const skipped = [];
    const failed = [];
    const skipOp = g.UnitOperationTypes ? g.UnitOperationTypes.SKIP_TURN : 'UNITOPERATION_SKIP_TURN';
    for (const cid of h.safe(() => me.Units.getUnitIds(), []) || []) {
      const u = h.safe(() => g.Units.get(cid), null);
      if (!u || !h.isUnitReady(u)) continue;
      const uid = h.idOf(u.id);
      const check = h.safe(() => g.Game.UnitOperations.canStart(cid, skipOp, {}, false), null);
      if (check && check.Success) {
        g.Game.UnitOperations.sendRequest(cid, skipOp, {});
        skipped.push(uid);
        continue;
      }
      const waitCheck = h.safe(() => g.Game.UnitOperations.canStart(cid, 'UNITOPERATION_WAIT_FOR', {}, false), null);
      if (waitCheck && waitCheck.Success) {
        g.Game.UnitOperations.sendRequest(cid, 'UNITOPERATION_WAIT_FOR', {});
        skipped.push(uid);
      } else {
        failed.push({ id: uid, reasons: h.failureReasons(check) });
      }
    }
    return { ok: true, skippedCount: skipped.length, skipped, failed };
  },
};
