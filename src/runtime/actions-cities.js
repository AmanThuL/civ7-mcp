// City and town mutation actions for Civ VII 1.5.1.
// No imports (concatenated with globals.js before injection into Cohtml V8).
// Parameter shapes verified against Base/modules/base-standard/ui/**/*.js (1.5.1).

export const CITY_ACTION_HANDLERS = {
  setCityProduction(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    const itemQuery = String(args.item || '').trim();
    if (!itemQuery) h.fail('item is required (key or localized name)');

    const resolved =
      h.resolveTableItem('Constructibles', 'ConstructibleType', itemQuery) ? { kind: 'Constructible', row: h.resolveTableItem('Constructibles', 'ConstructibleType', itemQuery), field: 'ConstructibleType', argKey: 'ConstructibleType' }
        : h.resolveTableItem('Units', 'UnitType', itemQuery) ? { kind: 'Unit', row: h.resolveTableItem('Units', 'UnitType', itemQuery), field: 'UnitType', argKey: 'UnitType' }
          : h.resolveTableItem('Projects', 'ProjectType', itemQuery) ? { kind: 'Project', row: h.resolveTableItem('Projects', 'ProjectType', itemQuery), field: 'ProjectType', argKey: 'ProjectType' }
            : null;
    if (!resolved) {
      return { ok: false, action: 'set_city_production', city: h.text(c.name), item: itemQuery, reasons: [`Unknown unit, constructible, or project "${itemQuery}"`] };
    }

    const op = g.CityOperationTypes ? g.CityOperationTypes.BUILD : 'CITYOPERATION_BUILD';
    const buildArgs = { [resolved.argKey]: resolved.row.$hash ?? h.hashOf(resolved.row[resolved.field]) };

    let chosenPlot = null;
    if (resolved.kind === 'Constructible') {
      if (Number.isInteger(args.x) && Number.isInteger(args.y)) {
        chosenPlot = { x: args.x, y: args.y };
      } else if (c.Yields && typeof c.Yields.calculateAllBuildingsPlacements === 'function') {
        const res = h.safe(() => c.Yields.calculateAllBuildingsPlacements(), null);
        const match = res && Array.isArray(res.buildings)
          ? res.buildings.find(b => b.constructibleType === resolved.row.$hash || b.constructibleType === resolved.row.$index || b.constructibleType === resolved.row.ConstructibleType)
          : null;
        if (match && match.placements && match.placements.length) {
          const sorted = [...match.placements].sort((a, b2) =>
            b2.yieldChanges.reduce((s, v) => s + v, 0) - a.yieldChanges.reduce((s, v) => s + v, 0),
          );
          chosenPlot = h.locFromIndex(sorted[0].plotID);
        }
      }
      if (chosenPlot) {
        buildArgs.X = chosenPlot.x;
        buildArgs.Y = chosenPlot.y;
      }
    }

    if (args.replaceQueue && c.BuildQueue) {
      const removeMode = g.CityOperationsParametersValues ? g.CityOperationsParametersValues.RemoveAt : 'RemoveAt';
      const curLen = h.safe(() => c.BuildQueue.getQueue().length, 0);
      for (let i = curLen - 1; i >= 0; i--) {
        const rmArgs = { InsertMode: removeMode, QueueLocation: i };
        const rmCheck = h.safe(() => g.Game.CityOperations.canStart(c.id, op, rmArgs, false), null);
        if (rmCheck && rmCheck.Success) {
          g.Game.CityOperations.sendRequest(c.id, op, rmArgs);
        }
      }
    }

    const check = g.Game.CityOperations.canStart(c.id, op, buildArgs, false);
    if (!check || !check.Success) {
      return {
        ok: false, action: 'set_city_production', city: h.text(c.name),
        item: resolved.row[resolved.field], plot: chosenPlot, reasons: h.failureReasons(check),
      };
    }
    const sent = g.Game.CityOperations.sendRequest(c.id, op, buildArgs);
    return {
      ok: true, sent: Boolean(sent), action: 'set_city_production',
      city: { id: h.idOf(c.id), name: h.text(c.name) },
      kind: resolved.kind, item: resolved.row[resolved.field],
      name: h.text(resolved.row.Name || resolved.row[resolved.field]),
      plot: chosenPlot, replacedQueue: Boolean(args.replaceQueue),
    };
  },

  purchaseItem(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    const itemQuery = String(args.item || '').trim();
    const conRow = h.resolveTableItem('Constructibles', 'ConstructibleType', itemQuery);
    const unitRow = conRow ? null : h.resolveTableItem('Units', 'UnitType', itemQuery);
    if (!conRow && !unitRow) {
      return { ok: false, action: 'purchase_item', city: h.text(c.name), item: itemQuery, reasons: [`Unknown purchasable unit or constructible "${itemQuery}"`] };
    }

    const cmd = g.CityCommandTypes ? g.CityCommandTypes.PURCHASE : 'CITYCOMMAND_PURCHASE';
    const buyArgs = conRow
      ? { ConstructibleType: conRow.$hash ?? h.hashOf(conRow.ConstructibleType) }
      : { UnitType: unitRow.$hash ?? h.hashOf(unitRow.UnitType) };

    let chosenPlot = null;
    if (conRow) {
      if (Number.isInteger(args.x) && Number.isInteger(args.y)) {
        chosenPlot = { x: args.x, y: args.y };
      } else if (c.Yields && typeof c.Yields.calculateAllBuildingsPlacements === 'function') {
        const res = h.safe(() => c.Yields.calculateAllBuildingsPlacements(), null);
        const match = res && Array.isArray(res.buildings)
          ? res.buildings.find(b => b.constructibleType === conRow.$hash || b.constructibleType === conRow.$index || b.constructibleType === conRow.ConstructibleType)
          : null;
        if (match && match.placements && match.placements.length) {
          const sorted = [...match.placements].sort((a, b2) =>
            b2.yieldChanges.reduce((s, v) => s + v, 0) - a.yieldChanges.reduce((s, v) => s + v, 0),
          );
          chosenPlot = h.locFromIndex(sorted[0].plotID);
        }
      }
      if (chosenPlot) {
        buyArgs.X = chosenPlot.x;
        buyArgs.Y = chosenPlot.y;
      }
    }

    const goldBefore = h.safe(() => me.Treasury.goldBalance, null);
    const check = g.Game.CityCommands.canStart(c.id, cmd, buyArgs, false);
    if (!check || !check.Success) {
      return {
        ok: false, action: 'purchase_item', city: h.text(c.name),
        item: conRow ? conRow.ConstructibleType : unitRow.UnitType,
        goldBefore, cost: check ? check.Cost ?? null : null, reasons: h.failureReasons(check),
      };
    }
    const sent = g.Game.CityCommands.sendRequest(c.id, cmd, buyArgs);
    return {
      ok: true, sent: Boolean(sent), action: 'purchase_item',
      city: { id: h.idOf(c.id), name: h.text(c.name) },
      item: conRow ? conRow.ConstructibleType : unitRow.UnitType,
      name: h.text((conRow || unitRow).Name || (conRow ? conRow.ConstructibleType : unitRow.UnitType)),
      plot: chosenPlot, cost: check.Cost ?? null, goldBefore,
      goldAfter: h.safe(() => me.Treasury.goldBalance, null),
    };
  },

  manageBuildQueue(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    const op = g.CityOperationTypes ? g.CityOperationTypes.BUILD : 'CITYOPERATION_BUILD';
    const vals = g.CityOperationsParametersValues || { RemoveAt: 'RemoveAt', Swap: 'Swap' };
    const action = String(args.action || '').toLowerCase();

    if (action === 'clear') {
      const len = h.safe(() => c.BuildQueue.getQueue().length, 0);
      let removed = 0;
      for (let i = len - 1; i >= 0; i--) {
        const rm = { InsertMode: vals.RemoveAt, QueueLocation: i };
        const check = g.Game.CityOperations.canStart(c.id, op, rm, false);
        if (check && check.Success) {
          g.Game.CityOperations.sendRequest(c.id, op, rm);
          removed++;
        }
      }
      return { ok: true, action, city: h.text(c.name), removed };
    }

    const index = h.num(args.index, 'index');
    let opArgs = null;
    if (action === 'remove') opArgs = { InsertMode: vals.RemoveAt, QueueLocation: index };
    else if (action === 'move_up') opArgs = { InsertMode: vals.Swap, QueueSourceLocation: index, QueueDestinationLocation: index - 1 };
    else if (action === 'move_down') opArgs = { InsertMode: vals.Swap, QueueSourceLocation: index, QueueDestinationLocation: index + 1 };
    else h.fail('manageBuildQueue action must be remove, move_up, move_down, or clear');

    const check = g.Game.CityOperations.canStart(c.id, op, opArgs, false);
    if (!check || !check.Success) return { ok: false, action, city: h.text(c.name), index, reasons: h.failureReasons(check) };
    g.Game.CityOperations.sendRequest(c.id, op, opArgs);
    return { ok: true, action, city: h.text(c.name), index };
  },

  placeCityPopulation(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    const x = h.num(args.x, 'x');
    const y = h.num(args.y, 'y');

    if (args.specialist) {
      const idx = g.GameplayMap.getIndexFromXY(x, y);
      const op = g.PlayerOperationTypes ? g.PlayerOperationTypes.ASSIGN_WORKER : 'PLAYEROPERATION_ASSIGN_WORKER';
      const wArgs = { Location: idx, Amount: 1 };
      const check = g.Game.PlayerOperations.canStart(meId, op, wArgs, false);
      if (!check || !check.Success) return { ok: false, action: 'place_specialist', city: h.text(c.name), x, y, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, op, wArgs);
      return { ok: true, action: 'place_specialist', city: h.text(c.name), x, y };
    }

    const cmd = g.CityCommandTypes ? g.CityCommandTypes.EXPAND : 'CITYCOMMAND_EXPAND';
    const eArgs = { X: x, Y: y };
    const check = g.Game.CityCommands.canStart(c.id, cmd, eArgs, false);
    if (!check || !check.Success) return { ok: false, action: 'expand_city', city: h.text(c.name), x, y, reasons: h.failureReasons(check) };
    g.Game.CityCommands.sendRequest(c.id, cmd, eArgs);
    return { ok: true, action: 'expand_city', city: h.text(c.name), x, y };
  },

  setTownFocus(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    const focus = String(args.focus || '').trim();
    if (!c.isTown) {
      return { ok: false, action: 'set_town_focus', city: h.text(c.name), reasons: ['Settlement is a City, not a Town'] };
    }
    if (focus.toLowerCase() === 'confirm') {
      const op = g.CityOperationTypes ? g.CityOperationTypes.CONSIDER_TOWN_PROJECT : 'CITYOPERATION_CONSIDER_TOWN_PROJECT';
      g.Game.CityOperations.sendRequest(c.id, op, {});
      return { ok: true, action: 'confirm_town_focus', city: h.text(c.name) };
    }
    const noProj = g.ProjectTypes && g.ProjectTypes.NO_PROJECT !== undefined ? g.ProjectTypes.NO_PROJECT : -1;
    let gArgs;
    if (focus.toUpperCase() === 'GROWTH') {
      gArgs = { GrowthType: 0, ProjectType: noProj, City: h.idOf(c.id) };
    } else {
      const row = h.resolveTableItem('Projects', 'ProjectType', focus);
      if (!row) return { ok: false, action: 'set_town_focus', city: h.text(c.name), reasons: [`Unknown town focus project "${focus}"`] };
      gArgs = { GrowthType: 1, ProjectType: row.$index, City: h.idOf(c.id) };
    }
    const cmd = g.CityCommandTypes ? g.CityCommandTypes.CHANGE_GROWTH_MODE : 'CITYCOMMAND_CHANGE_GROWTH_MODE';
    const check = g.Game.CityCommands.canStart(c.id, cmd, gArgs, false);
    if (!check || !check.Success) return { ok: false, action: 'set_town_focus', city: h.text(c.name), focus, reasons: h.failureReasons(check) };
    g.Game.CityCommands.sendRequest(c.id, cmd, gArgs);
    if (g.CityOperationTypes && g.CityOperationTypes.CONSIDER_TOWN_PROJECT !== undefined) {
      h.safe(() => g.Game.CityOperations.sendRequest(c.id, g.CityOperationTypes.CONSIDER_TOWN_PROJECT, {}));
    }
    return { ok: true, action: 'set_town_focus', city: h.text(c.name), focus };
  },

  upgradeTownToCity(g, args = {}) {
    const h = makeHelpers(g);
    const { me } = h.requireInGame();
    const c = h.ownCity(me, args.city);
    if (!c.isTown) {
      return { ok: false, action: 'upgrade_town_to_city', city: h.text(c.name), reasons: ['Settlement is already a City'] };
    }
    const cmd = g.CityCommandTypes ? g.CityCommandTypes.PURCHASE : 'CITYCOMMAND_PURCHASE';
    const uArgs = { Directive: g.OrderTypes ? g.OrderTypes.ORDER_TOWN_UPGRADE : 'ORDER_TOWN_UPGRADE' };
    const cost = h.safe(() => c.Gold.getTownUpgradeCost(), null);
    const goldBefore = h.safe(() => me.Treasury.goldBalance, null);
    const check = g.Game.CityCommands.canStart(c.id, cmd, uArgs, false);
    if (!check || !check.Success) {
      return { ok: false, action: 'upgrade_town_to_city', city: h.text(c.name), cost, goldBefore, reasons: h.failureReasons(check) };
    }
    g.Game.CityCommands.sendRequest(c.id, cmd, uArgs);
    return { ok: true, action: 'upgrade_town_to_city', city: h.text(c.name), cost, goldBefore, goldAfter: h.safe(() => me.Treasury.goldBalance, null) };
  },
};
