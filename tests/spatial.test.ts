import test from 'node:test';
import assert from 'node:assert/strict';
import { annotatePlaces, describePlace, hexSteps } from '../src/spatial/where';
import { bearing, homeLandmass, overviewMap } from '../src/spatial/geography';

test('hexSteps handles odd/even rows and east-west wrap', () => {
  assert.deepEqual(hexSteps(0, 0, 1, 0), { distance: 1, text: 'E1' });
  assert.deepEqual(hexSteps(0, 0, 0, 1), { distance: 1, text: 'NE1' });
  assert.deepEqual(hexSteps(0, 1, 1, 2), { distance: 1, text: 'NE1' });
  assert.deepEqual(hexSteps(0, 0, 9, 0, 10), { distance: 1, text: 'W1' });
});

test('describePlace and annotatePlaces respect empty plots cache', () => {
  const landmarkOnly = {
    meta: { grid: { width: 20, height: 10 } },
    cities: [{ name: 'Roma', x: 5, y: 5 }],
    map: { plots: [] },
    names: {},
  };
  assert.equal(describePlace(5, 5, landmarkOnly), 'Roma center');
  const out = annotatePlaces({ x: 6, y: 5 }, landmarkOnly);
  assert.equal(out.where, 'Roma E1');
  assert.ok(!out.where.includes('unrevealed'));

  const withPlots = {
    ...landmarkOnly,
    map: { plots: [[6, 5, 'VISIBLE', 'TERRAIN_GRASS', 'FEATURE_FOREST', null, 0, null]] },
    names: { TERRAIN_GRASS: 'Grass', FEATURE_FOREST: 'Forest' },
  };
  assert.equal(annotatePlaces({ x: 6, y: 5 }, withPlots).where, 'Roma E1 (Grass·Forest)');
});

test('bearing, homeLandmass, and overviewMap produce fog-aware summaries', () => {
  assert.equal(bearing(1, 1, 1, 3, 20), 'N');
  assert.equal(bearing(0, 0, 19, 0, 20), 'W');
  const snap = {
    meta: { localPlayerId: 0, grid: { width: 4, height: 4 } },
    cities: [{ name: 'Roma', x: 1, y: 1, isCapital: true }],
    map: {
      plots: [
        [1, 1, 'VISIBLE', 'TERRAIN_GRASS', null, null, 0, null],
        [2, 1, 'VISIBLE', 'TERRAIN_GRASS', null, null, -1, null],
        [1, 2, 'VISIBLE', 'TERRAIN_OCEAN', null, null, -1, null],
      ],
    },
  };
  const land = homeLandmass(snap);
  assert.equal(land.size, 2);
  assert.equal(land.closed, false);
  const pic = overviewMap(snap, 4);
  assert.equal(pic[0], '★');
});
