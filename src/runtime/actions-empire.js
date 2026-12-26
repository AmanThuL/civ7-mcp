// Empire, research, policies, resources, diplomacy, choices, turn & save actions for Civ VII 1.5.1.
// No imports (concatenated with globals.js before injection into Cohtml V8).

export const EMPIRE_ACTION_HANDLERS = {
  setResearch(g, args = {}) {
    const h = makeHelpers(g);
    const { meId } = h.requireInGame();
    const category = String(args.category || 'tech').toLowerCase() === 'civic' ? 'civic' : 'tech';
    const asGoal = Boolean(args.asGoal);
    const row = h.resolveTableItem('ProgressionTreeNodes', 'ProgressionTreeNodeType', args.node);
    if (!row) {
      return { ok: false, action: 'set_research', category, node: args.node, reasons: [`Unknown tech/civic node "${args.node}"`] };
    }
    const opName = category === 'tech'
      ? (asGoal ? 'SET_TECH_TREE_TARGET_NODE' : 'SET_TECH_TREE_NODE')
      : (asGoal ? 'SET_CULTURE_TREE_TARGET_NODE' : 'SET_CULTURE_TREE_NODE');
    const op = g.PlayerOperationTypes && g.PlayerOperationTypes[opName] !== undefined ? g.PlayerOperationTypes[opName] : opName;
    const params = { ProgressionTreeNodeType: row.$hash ?? h.hashOf(row.ProgressionTreeNodeType) };
    const check = g.Game.PlayerOperations.canStart(meId, op, params, false);
    if (!check || !check.Success) {
      return { ok: false, action: 'set_research', category, node: row.ProgressionTreeNodeType, reasons: h.failureReasons(check) };
    }
    const sent = g.Game.PlayerOperations.sendRequest(meId, op, params);
    // Cleanly close lingering completion banner if present (safe: never touches active narrative popups)
    h.safe(() => {
      const el = g.document && g.document.querySelector('screen-tech-civic-complete');
      const comp = el && (el.component || el._component);
      if (comp && typeof comp.close === 'function') comp.close();
    });
    return {
      ok: true, sent: Boolean(sent), action: 'set_research', category, asGoal,
      node: row.ProgressionTreeNodeType, name: h.text(row.Name || row.ProgressionTreeNodeType),
    };
  },

  setPolicies(g, args = {}) {
    const h = makeHelpers(g);
    const { meId } = h.requireInGame();
    const results = [];
    const paramsEnum = g.PlayerOperationParameters || { Activate: 1, Deactivate: 2 };

    if (args.government) {
      const govRow = h.resolveTableItem('Governments', 'GovernmentType', args.government);
      if (!govRow) {
        results.push({ ok: false, kind: 'government', item: args.government, reasons: ['Unknown government'] });
      } else {
        const gOp = g.PlayerOperationTypes ? g.PlayerOperationTypes.CHANGE_GOVERNMENT : 'CHANGE_GOVERNMENT';
        const gArgs = { GovernmentType: govRow.$index, Action: paramsEnum.Activate };
        const check = g.Game.PlayerOperations.canStart(meId, gOp, gArgs, false);
        if (check && check.Success) {
          g.Game.PlayerOperations.sendRequest(meId, gOp, gArgs);
          results.push({ ok: true, kind: 'government', item: govRow.GovernmentType });
        } else {
          results.push({ ok: false, kind: 'government', item: govRow.GovernmentType, reasons: h.failureReasons(check) });
        }
      }
    }

    const tOp = g.PlayerOperationTypes ? g.PlayerOperationTypes.CHANGE_TRADITION : 'CHANGE_TRADITION';
    const apply = (list, mode) => {
      for (const name of list || []) {
        const row = h.resolveTableItem('Traditions', 'TraditionType', name);
        if (!row) {
          results.push({ ok: false, kind: mode, item: name, reasons: ['Unknown tradition/policy'] });
          continue;
        }
        const tArgs = { TraditionType: row.$index, Action: mode === 'activate' ? paramsEnum.Activate : paramsEnum.Deactivate };
        const check = g.Game.PlayerOperations.canStart(meId, tOp, tArgs, false);
        if (check && check.Success) {
          g.Game.PlayerOperations.sendRequest(meId, tOp, tArgs);
          results.push({ ok: true, kind: mode, item: row.TraditionType, name: h.text(row.Name || row.TraditionType) });
        } else {
          results.push({ ok: false, kind: mode, item: row.TraditionType, reasons: h.failureReasons(check) });
        }
      }
    };
    apply(args.deactivate, 'deactivate');
    apply(args.activate, 'activate');

    const confirmOp = g.PlayerOperationTypes && g.PlayerOperationTypes.CONSIDER_ASSIGN_TRADITIONS;
    if (confirmOp !== undefined) {
      h.safe(() => g.Game.PlayerOperations.sendRequest(meId, confirmOp, {}));
    }
    return { ok: results.every(r => r.ok), action: 'set_policies', results };
  },

  manageResources(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const action = String(args.action || '').toLowerCase();
    const assignOp = g.PlayerOperationTypes ? g.PlayerOperationTypes.ASSIGN_RESOURCE : 'ASSIGN_RESOURCE';
    const paramsEnum = g.PlayerOperationParameters || { Activate: 1, Deactivate: 2, Clear: 3 };

    if (action === 'confirm') {
      const confirmOp = g.PlayerOperationTypes ? g.PlayerOperationTypes.CONSIDER_ASSIGN_RESOURCE : 'CONSIDER_ASSIGN_RESOURCE';
      g.Game.PlayerOperations.sendRequest(meId, confirmOp, {});
      return { ok: true, action: 'confirm_resources' };
    }

    const c = h.ownCity(me, args.city);
    if (action === 'clear_city') {
      const noRes = g.ResourceTypes && g.ResourceTypes.NO_RESOURCE !== undefined ? g.ResourceTypes.NO_RESOURCE : -1;
      const rArgs = { ResourceType: noRes, City: h.idOf(c.id), Action: paramsEnum.Clear };
      const check = g.Game.PlayerOperations.canStart(meId, assignOp, rArgs, false);
      if (!check || !check.Success) return { ok: false, action, city: h.text(c.name), reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, assignOp, rArgs);
      return { ok: true, action, city: h.text(c.name) };
    }

    const resourceIndex = h.num(args.resourceIndex, 'resourceIndex');
    const isOffMap = Boolean(args.isOffMap);
    const location = g.GameplayMap.getLocationFromIndex(resourceIndex);
    const rArgs = action === 'unassign'
      ? { Location: location, City: h.idOf(c.id), ID: isOffMap ? resourceIndex : -1, Action: paramsEnum.Deactivate }
      : { Location: location, City: h.idOf(c.id), Flags: isOffMap, ID: isOffMap ? resourceIndex : -1 };
    if (action !== 'assign' && action !== 'unassign') {
      h.fail('manageResources action must be assign, unassign, clear_city, or confirm');
    }
    const check = g.Game.PlayerOperations.canStart(meId, assignOp, rArgs, false);
    if (!check || !check.Success) return { ok: false, action, city: h.text(c.name), resourceIndex, reasons: h.failureReasons(check) };
    g.Game.PlayerOperations.sendRequest(meId, assignOp, rArgs);
    return { ok: true, action, city: h.text(c.name), resourceIndex };
  },

  diplomaticAction(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const action = String(args.action || '').toLowerCase();
    const targetId = Number.isInteger(args.targetPlayerId) ? args.targetPlayerId : null;

    if (action === 'respond_first_meet') {
      if (targetId === null) h.fail('targetPlayerId is required for respond_first_meet');
      const tone = String(args.subAction || 'neutral').toUpperCase();
      const FM = g.DiplomacyPlayerFirstMeets || {};
      const greeting = FM[`PLAYER_REALATIONSHIP_FIRSTMEET_${tone}`] ?? FM[`PLAYER_RELATIONSHIP_FIRSTMEET_${tone}`];
      if (greeting === undefined) h.fail(`Unknown first-meet response "${tone}". Use friendly, neutral, or unfriendly.`);
      const op = g.PlayerOperationTypes ? g.PlayerOperationTypes.RESPOND_DIPLOMATIC_FIRST_MEET : 'RESPOND_DIPLOMATIC_FIRST_MEET';
      const fArgs = { Player1: meId, Player2: targetId, Type: greeting };
      const check = g.Game.PlayerOperations.canStart(meId, op, fArgs, false);
      if (!check || !check.Success) return { ok: false, action, targetPlayerId: targetId, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, op, fArgs);
      return { ok: true, action, targetPlayerId: targetId, response: tone.toLowerCase() };
    }

    if (targetId === null || !h.met(me, meId, targetId)) {
      return { ok: false, action, targetPlayerId: targetId, reasons: ['Target player has not been met yet'] };
    }

    if (action === 'respond_proposal') {
      const accept = String(args.subAction || 'accept').toLowerCase() === 'accept';
      const evs = h.safe(() => g.Game.Diplomacy.getPlayerEvents(meId), []) || [];
      const ev = evs.find(e => !e.hidden && e.targetPlayer === meId && e.initialPlayer === targetId);
      if (!ev) return { ok: false, action, targetPlayerId: targetId, reasons: ['No pending proposal from this player'] };
      const R = g.DiplomacyResponseTypes || g.DiplomaticResponseTypes || {};
      const resp = accept ? (R.DIPLOMACY_RESPONSE_ACCEPT ?? 'DIPLOMACY_RESPONSE_ACCEPT') : (R.DIPLOMACY_RESPONSE_REJECT ?? 'DIPLOMACY_RESPONSE_REJECT');
      const op = g.PlayerOperationTypes ? g.PlayerOperationTypes.RESPOND_DIPLOMATIC_ACTION : 'RESPOND_DIPLOMATIC_ACTION';
      const pArgs = { ID: ev.uniqueID ?? ev.id, Type: resp };
      const check = g.Game.PlayerOperations.canStart(meId, op, pArgs, false);
      if (!check || !check.Success) return { ok: false, action, targetPlayerId: targetId, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, op, pArgs);
      return { ok: true, action, targetPlayerId: targetId, accepted: accept };
    }

    if (action === 'cancel_alliance') {
      if (!args.confirm) return { ok: false, action, targetPlayerId: targetId, reasons: ['Cancelling an alliance is high-impact. Pass confirm=true to proceed.'] };
      const op = g.PlayerOperationTypes ? g.PlayerOperationTypes.CANCEL_ALLIANCE : 'CANCEL_ALLIANCE';
      const aType = g.DiplomacyActionTypes ? g.DiplomacyActionTypes.DIPLOMACY_ACTION_FORM_ALLIANCE : 'DIPLOMACY_ACTION_FORM_ALLIANCE';
      const cArgs = { Player1: meId, Player2: targetId, Type: aType };
      const check = g.Game.PlayerOperations.canStart(meId, op, cArgs, false);
      if (!check || !check.Success) return { ok: false, action, targetPlayerId: targetId, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, op, cArgs);
      return { ok: true, action, targetPlayerId: targetId };
    }

    if (action === 'propose_peace' || action === 'accept_peace' || action === 'reject_peace') {
      const dir = g.DiplomacyDealDirection ? g.DiplomacyDealDirection.OUTGOING : 0;
      const dealId = { direction: dir, player1: meId, player2: targetId };
      const PA = g.DiplomacyDealProposalActions || { PROPOSED: 1, ACCEPTED: 2, REJECTED: 3 };
      if (action === 'propose_peace') {
        g.Game.DiplomacyDeals.clearWorkingDeal(dealId);
        g.Game.DiplomacyDeals.addItemToWorkingDeal(dealId, {
          type: g.DiplomacyDealItemTypes ? g.DiplomacyDealItemTypes.AGREEMENTS : 'AGREEMENTS',
          agreementType: g.DiplomacyDealItemAgreementTypes ? g.DiplomacyDealItemAgreementTypes.MAKE_PEACE : 'MAKE_PEACE',
        });
        g.Game.DiplomacyDeals.sendWorkingDeal(dealId, PA.PROPOSED);
        return { ok: true, action, targetPlayerId: targetId };
      }
      g.Game.DiplomacyDeals.sendWorkingDeal(dealId, action === 'accept_peace' ? PA.ACCEPTED : PA.REJECTED);
      return { ok: true, action, targetPlayerId: targetId };
    }

    if (action === 'start_action') {
      const sub = String(args.subAction || '');
      if (/DECLARE_WAR/i.test(sub) && !args.confirm) {
        return { ok: false, action, subAction: sub, targetPlayerId: targetId, reasons: ['Declaring war is destructive. Pass confirm=true to proceed.'] };
      }
      const T = g.DiplomacyActionTargetTypes;
      const G = g.DiplomacyActionGroups;
      const projects = h.safe(() => g.Game.Diplomacy.getProjectDataForUI(meId, targetId, T.NO_DIPLOMACY_TARGET, G.NO_DIPLOMACY_ACTION_GROUP, -1, T.NO_DIPLOMACY_TARGET), []) || [];
      const proj = projects.find(p => p.actionTypeName === sub || p.actionTypeName.toLowerCase() === sub.toLowerCase());
      if (!proj) return { ok: false, action, subAction: sub, targetPlayerId: targetId, reasons: [`Diplomatic action "${sub}" is not currently offered for player ${targetId}`] };
      const opType = proj.operationType
        ?? (/DECLARE_WAR/i.test(proj.actionTypeName) ? (g.PlayerOperationTypes ? g.PlayerOperationTypes.DECLARE_WAR : 'PLAYEROPERATION_DECLARE_WAR') : null);
      const declareWarOp = g.PlayerOperationTypes && g.PlayerOperationTypes.DECLARE_WAR !== undefined
        ? g.PlayerOperationTypes.DECLARE_WAR
        : null;
      const isWarAction =
        /DECLARE_WAR|FORMAL_WAR|SURPRISE_WAR/i.test(String(proj.actionTypeName || '')) ||
        opType === 'PLAYEROPERATION_DECLARE_WAR' ||
        opType === 'DECLARE_WAR' ||
        (declareWarOp !== null && opType === declareWarOp);
      if (isWarAction && !args.confirm) {
        return { ok: false, action, subAction: proj.actionTypeName, targetPlayerId: targetId, reasons: ['Declaring war is destructive. Pass confirm=true to proceed.'] };
      }
      if (!opType) return { ok: false, action, subAction: proj.actionTypeName, targetPlayerId: targetId, reasons: ['Project listing is missing operationType'] };
      const dArgs = { Amount: 1, Player1: meId, Player2: targetId, Type: proj.actionType ?? h.hashOf(proj.actionTypeName) };
      if (Number.isInteger(args.secondaryTargetId)) dArgs.ID2 = args.secondaryTargetId;
      const check = g.Game.PlayerOperations.canStart(meId, opType, dArgs, false);
      if (!check || !check.Success) return { ok: false, action, subAction: sub, targetPlayerId: targetId, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, opType, dArgs);
      return { ok: true, action, subAction: proj.actionTypeName, targetPlayerId: targetId };
    }

    if (action === 'support_action') {
      const op = g.PlayerOperationTypes ? g.PlayerOperationTypes.SUPPORT_DIPLOMATIC_ACTION : 'SUPPORT_DIPLOMATIC_ACTION';
      const sArgs = { ID: h.num(args.secondaryTargetId, 'secondaryTargetId') };
      const check = g.Game.PlayerOperations.canStart(meId, op, sArgs, false);
      if (!check || !check.Success) return { ok: false, action, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, op, sArgs);
      return { ok: true, action, eventId: args.secondaryTargetId };
    }

    h.fail(`Unknown diplomatic action "${action}"`);
  },

  resolveChoice(g, args = {}) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const kind = String(args.kind || '').toLowerCase();
    const option = args.option !== undefined && args.option !== null ? String(args.option) : '';
    const P = g.PlayerOperationTypes || {};
    const PP = g.PlayerOperationParameters || { Activate: 1 };

    if (kind === 'narrative') {
      let targetKey = null;
      let storyId = null;
      if (g.document) {
        const root = g.document.querySelector('small-narrative-event') || g.document.querySelector('screen-narrative-event');
        if (root) {
          storyId = (root.component && root.component.targetStoryId) || (root._component && root._component.targetStoryId) || null;
          const btns = Array.from(g.document.querySelectorAll('fxs-reward-button'));
          if (/^\d+$/.test(option) && btns[Number(option)]) {
            const b = btns[Number(option)];
            targetKey = b.getAttribute('small-narrative-choice-key') || b.getAttribute('narrative-choice-key');
          } else {
            const match = btns.find(b => (b.getAttribute('small-narrative-choice-key') || b.getAttribute('narrative-choice-key')) === option);
            targetKey = match ? (match.getAttribute('small-narrative-choice-key') || match.getAttribute('narrative-choice-key')) : option;
          }
        }
      }
      if (!storyId) storyId = h.safe(() => me.Stories.getFirstPendingMetId(), null) || h.safe(() => me.Stories.getFirstPendingDiscoveryLastMetID(), null);
      if (!targetKey) targetKey = option || 'CLOSE';
      const nArgs = { TargetType: targetKey, Target: storyId, Action: PP.Activate };
      const check = g.Game.PlayerOperations.canStart(meId, P.CHOOSE_NARRATIVE_STORY_DIRECTION, nArgs, false);
      if (!check || !check.Success) return { ok: false, kind, option, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, P.CHOOSE_NARRATIVE_STORY_DIRECTION, nArgs);
      h.safe(() => {
        if (g.window && g.CustomEvent) g.window.dispatchEvent(new g.CustomEvent('ui-hide-small-narratives'));
      });
      return { ok: true, kind, targetKey, storyId };
    }

    const sendOp = (op, opArgs, meta) => {
      const check = g.Game.PlayerOperations.canStart(meId, op, opArgs, false);
      if (!check || !check.Success) return { ok: false, kind, ...meta, reasons: h.failureReasons(check) };
      g.Game.PlayerOperations.sendRequest(meId, op, opArgs);
      return { ok: true, kind, ...meta };
    };

    if (kind === 'celebration') return sendOp(P.CHOOSE_GOLDEN_AGE, { GoldenAgeType: h.hashOf(option) }, { option });
    if (kind === 'government') {
      const row = h.resolveTableItem('Governments', 'GovernmentType', option);
      if (!row) return { ok: false, kind, option, reasons: ['Unknown government'] };
      return sendOp(P.CHANGE_GOVERNMENT, { GovernmentType: row.$index, Action: PP.Activate }, { option: row.GovernmentType });
    }
    if (kind === 'pantheon') {
      const row = h.resolveTableItem('Beliefs', 'BeliefType', option);
      return sendOp(P.FOUND_PANTHEON, { BeliefType: row ? row.$hash : h.hashOf(option) }, { option: row ? row.BeliefType : option });
    }
    if (kind === 'religion') return sendOp(P.FOUND_RELIGION, { ReligionType: h.hashOf(option) }, { option });
    if (kind === 'belief') return sendOp(P.ADD_BELIEF, { BeliefType: h.hashOf(option) }, { option });
    if (kind === 'attribute') {
      if (option.toLowerCase() === 'confirm') return sendOp(P.CONSIDER_ASSIGN_ATTRIBUTE, {}, { option: 'confirm' });
      const row = h.resolveTableItem('ProgressionTreeNodes', 'ProgressionTreeNodeType', option);
      if (!row) return { ok: false, kind, option, reasons: ['Unknown attribute node'] };
      return sendOp(P.BUY_ATTRIBUTE_TREE_NODE, { ProgressionTreeNodeType: row.$index }, { option: row.ProgressionTreeNodeType });
    }
    if (kind === 'city_state_bonus') {
      const other = h.safe(() => g.Game.CityStates.getCityStateBonusToSelect(meId), null);
      return sendOp(P.CHOOSE_CITY_STATE_BONUS, { OtherPlayer: other, CityStateBonusType: h.hashOf(option) }, { option, otherPlayer: other });
    }
    if (kind === 'age_civ') return sendOp(P.CHOOSE_AGE_CIVILIZATION, { CivilizationType: h.hashOf(option) }, { option });
    if (kind === 'age_finish') return sendOp(P.SET_AGE_TRANSITION_DATA, { Finished: true }, {});
    if (kind === 'legacy_card') return sendOp(P.ADVANCED_START_MODIFY_DECK, { Type: 'ADD', ID: Number(option) }, { cardId: option });
    if (kind === 'legacy_finish') return sendOp(P.ADVANCED_START_MARK_COMPLETED, {}, {});
    if (kind === 'captured_city') {
      const DIRECTIVES = { liberate: 0, liberate_founder: 0, liberate_previous: 1, keep: 2, raze: 3, liberate_city_state: 4 };
      const key = option.toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(DIRECTIVES, key)) {
        return { ok: false, kind, option, reasons: [`Unknown captured_city option "${option}". Use keep, raze, liberate, liberate_founder, liberate_previous, or liberate_city_state.`] };
      }
      if (key !== 'keep' && !args.confirm) {
        return { ok: false, kind, option, reasons: [`${option} captured city is destructive. Pass confirm=true to proceed.`] };
      }
      const c = h.ownCity(me, args.city);
      const cmd = g.CityCommandTypes ? g.CityCommandTypes.DESTROY : 'CITYCOMMAND_DESTROY';
      const directive = DIRECTIVES[key];
      const check = g.Game.CityCommands.canStart(c.id, cmd, { Directive: directive }, false);
      if (!check || !check.Success) return { ok: false, kind, option, directive, reasons: h.failureReasons(check) };
      g.Game.CityCommands.sendRequest(c.id, cmd, { Directive: directive });
      return { ok: true, kind, option, directive, city: h.text(c.name) };
    }
    h.fail(`Unknown choice kind "${kind}"`);
  },

  dismissPopups(g, args = {}) {
    const h = makeHelpers(g);
    const { meId } = h.requireInGame();
    const closed = [];
    if (g.document) {
      h.safe(() => {
        const el = g.document.querySelector('screen-tech-civic-complete');
        if (el) {
          const comp = el.component || el._component;
          if (comp && typeof comp.close === 'function') comp.close();
          closed.push('tech-civic-complete');
        }
      });
      h.safe(() => {
        const btn = g.document.querySelector('screen-civilopedia fxs-close-button');
        if (btn && g.CustomEvent) { btn.dispatchEvent(new g.CustomEvent('action-activate', { bubbles: true })); closed.push('civilopedia'); }
      });
      h.safe(() => {
        if (g.document.querySelector('screen-great-works') && g.CustomEvent) {
          g.document.dispatchEvent(new g.CustomEvent('close-panel'));
          closed.push('great-works');
        }
      });
      h.safe(() => {
        const callout = g.document.querySelector('tutorial-callout');
        if (callout && g.window && g.CustomEvent) {
          const itemID = callout.getAttribute('itemid');
          g.window.dispatchEvent(new g.CustomEvent('LowerCalloutEvent', { detail: { itemID, optionNum: 2, nextID: '', closed: true } }));
          closed.push('advisor-callout');
        }
      });
      if (args.force) {
        h.safe(() => {
          if (g.document.querySelector('small-narrative-event') && g.window && g.CustomEvent) {
            g.window.dispatchEvent(new g.CustomEvent('ui-hide-small-narratives'));
            closed.push('small-narrative-event');
          }
        });
      }
    }
    // Clear advisor warning notifications directly via PlayerOperationTypes.VIEWED_ADVISOR_WARNING ({ Target: nid }),
    // even when no <tutorial-callout> overlay is currently mounted (notification-handlers.js:607-619).
    if (g.PlayerOperationTypes && g.PlayerOperationTypes.VIEWED_ADVISOR_WARNING !== undefined) {
      const op = g.PlayerOperationTypes.VIEWED_ADVISOR_WARNING;
      const nIds = h.safe(() => g.Game.Notifications.getIdsForPlayer(meId), []) || [];
      for (const nid of nIds) {
        const nt = h.safe(() => g.Game.Notifications.getTypeName(g.Game.Notifications.getType(nid)), '');
        if (!/ADVISOR_WARNING/i.test(String(nt))) continue;
        const wArgs = { Target: nid };
        const check = h.safe(() => g.Game.PlayerOperations.canStart(meId, op, wArgs, false), null);
        if (check && check.Success) {
          g.Game.PlayerOperations.sendRequest(meId, op, wArgs);
          closed.push(`advisor-warning:${h.idOf(nid)}`);
        }
      }
    }
    return { ok: true, closed };
  },

  sendEndTurn(g) {
    const h = makeHelpers(g);
    const { meId, me } = h.requireInGame();
    const blockers = h.getEndTurnBlockers(meId, me);
    if (blockers.length > 0) {
      return { ok: false, ended: false, turnBefore: g.Game.turn, blockers };
    }
    const turnBefore = g.Game.turn;
    g.GameContext.sendTurnComplete();
    return { ok: true, ended: true, turnBefore };
  },

  saveGame(g, args = {}) {
    const h = makeHelpers(g);
    h.requireInGame();
    const quick = Boolean(args.quick);
    if (quick) {
      const params = {
        Location: g.SaveLocations ? g.SaveLocations.LOCAL_STORAGE : 0,
        LocationCategories: g.SaveLocationCategories ? g.SaveLocationCategories.QUICKSAVE : 2,
        Type: h.safe(() => g.GameStateStorage.getGameConfigurationSaveType(), 0),
        ContentType: g.SaveFileTypes ? g.SaveFileTypes.GAME_STATE : 0,
        FileName: h.text('LOC_QUICK_SAVE_NAME') || 'QuickSave',
        Overwrite: true,
      };
      g.Network.saveGame(params);
      return { ok: true, quick: true, fileName: params.FileName };
    }
    const overwrite = Boolean(args.overwrite);
    if (overwrite && !args.confirm) {
      return { ok: false, action: 'save_game', reasons: ['Overwriting an existing save discards it. Pass confirm=true to proceed.'] };
    }
    const rawName = String(args.name || `MCP_T${g.Game.turn}_${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64);
    const params = {
      Location: g.SaveLocations ? g.SaveLocations.LOCAL_STORAGE : 0,
      LocationCategories: g.SaveLocationCategories ? g.SaveLocationCategories.NORMAL : 0,
      Type: h.safe(() => g.GameStateStorage.getGameConfigurationSaveType(), 0),
      ContentType: g.SaveFileTypes ? g.SaveFileTypes.GAME_STATE : 0,
      FileName: rawName,
      Overwrite: overwrite,
    };
    g.Network.saveGame(params);
    return { ok: true, quick: false, fileName: rawName };
  },

  loadGame(g, args = {}) {
    const h = makeHelpers(g);
    if (!args.confirm) {
      return { ok: false, action: 'load_game', reasons: ['Loading a save discards unsaved progress. Pass confirm=true to proceed.'] };
    }
    const rawFileName = String(args.fileName ?? '');
    const fileName = rawFileName.trim();
    if (!fileName) h.fail('fileName is required');
    if (
      /[\u0000-\u001f\u007f-\u009f]/.test(rawFileName) ||
      fileName.includes('\\') ||
      fileName.startsWith('/') ||
      /^[a-zA-Z]:/.test(fileName) ||
      fileName.split('/').includes('..')
    ) {
      return {
        ok: false,
        action: 'load_game',
        reasons: ['Invalid save file name: absolute paths, ".." path segments, backslashes, drive prefixes, and control characters are not allowed.'],
      };
    }
    g.Network.loadGame({
      Location: g.SaveLocations ? g.SaveLocations.LOCAL_STORAGE : 0,
      LocationCategories: g.SaveLocationCategories ? g.SaveLocationCategories.NORMAL : 0,
      Type: h.safe(() => g.GameStateStorage.getGameConfigurationSaveType(), 0),
      ContentType: g.SaveFileTypes ? g.SaveFileTypes.GAME_STATE : 0,
      FileName: fileName,
    }, g.ServerType ? g.ServerType.SERVER_TYPE_NONE : 0);
    return { ok: true, action: 'load_game', fileName };
  },
};
