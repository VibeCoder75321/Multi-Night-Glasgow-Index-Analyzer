const test = require('node:test');
const assert = require('node:assert/strict');
const changed = require('../WhatChanged.js');

const componentKeys = ['skew', 'spike', 'flatTop', 'topHeavy', 'multiPeak', 'noPause', 'inspirRate', 'multiBreath', 'ampVar'];

function night(date, scores = {}, extra = {}) {
    const weightedGI = Object.fromEntries(componentKeys.map(key => [key, scores[key] === undefined ? 0 : scores[key]]));
    weightedGI.overall = componentKeys.reduce((total, key) => total + weightedGI[key], 0);
    return { date, duration: 8, weightedGI, ...extra };
}

function options(baselineStart = '2026-02-01', baselineEnd = baselineStart, currentStart = '2026-02-02', currentEnd = currentStart, minHours = 0) {
    return { baseline: { start: baselineStart, end: baselineEnd }, current: { start: currentStart, end: currentEnd }, minHours };
}

function close(actual, expected) {
    assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} should be close to ${expected}`);
}

test('latest uses two distinct real dates, including gaps, without mutating input', () => {
    const nights = [night('2026-03-01'), night('2026-02-28'), night('2026-03-01'), night('2026-02-30')];
    const snapshot = JSON.stringify(nights);
    assert.deepEqual(changed.getPresetRanges(nights, 'latest'), {
        baseline: { start: '2026-02-28', end: '2026-02-28' },
        current: { start: '2026-03-01', end: '2026-03-01' }
    });
    assert.equal(JSON.stringify(nights), snapshot);
    assert.equal(changed.getPresetRanges([night('2026-03-01'), night('2026-03-01')], 'latest'), null);
    assert.equal(changed.getPresetRanges([], '7'), null);
    assert.equal(changed.getPresetRanges(nights, 'unknown'), null);
});

test('calendar presets cross month, year, and leap-day boundaries without filling gaps', () => {
    assert.deepEqual(changed.getPresetRanges([night('2026-01-03')], '7'), {
        baseline: { start: '2025-12-21', end: '2025-12-27' },
        current: { start: '2025-12-28', end: '2026-01-03' }
    });
    assert.deepEqual(changed.getPresetRanges([night('2024-03-01')], '30'), {
        baseline: { start: '2024-01-02', end: '2024-01-31' },
        current: { start: '2024-02-01', end: '2024-03-01' }
    });
});

test('duration exclusions never move the preset anchor or silently substitute older nights', () => {
    const nights = [night('2026-02-01'), night('2026-02-02', {}, { duration: 2 })];
    const ranges = changed.getPresetRanges(nights, 'latest');
    assert.equal(ranges.current.end, '2026-02-02');
    const filtered = changed.compare(nights, { ...ranges, minHours: 4 });
    assert.equal(filtered.status, 'empty');
    assert.equal(filtered.current.shortExcluded, 1);
    assert.equal(filtered.current.count, 0);
    assert.equal(changed.compare(nights, { ...ranges, minHours: 0 }).status, 'ok');
});

test('periods average eligible nights equally and report coverage, hours, spread and percent', () => {
    const nights = [
        night('2026-02-01', { skew: 1 }, { duration: 4 }),
        night('2026-02-03', { skew: 3 }, { duration: 12 }),
        night('2026-02-04', { skew: 1 }, { duration: 6 })
    ];
    const result = changed.compare(nights, options('2026-02-01', '2026-02-03', '2026-02-04'));
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.baseline, {
        start: '2026-02-01', end: '2026-02-03', count: 2, hours: 16,
        shortExcluded: 0, invalidExcluded: 0, dates: ['2026-02-01', '2026-02-03'], overallMin: 1, overallMax: 3
    });
    assert.deepEqual(result.overall, { baseline: 2, current: 1, delta: -1, percent: -50 });
    assert.equal(result.components[0].key, 'skew');
    assert.equal(result.components.length, 9);
    assert.ok(result.notes.some(note => /2 of 3 calendar dates/.test(note)));
    assert.ok(result.notes.some(note => /fewer than 3/.test(note)));
    assert.ok(result.notes.some(note => /observed variation/.test(note)));
});

test('component changes remain visible when opposing changes cancel in the overall index', () => {
    const result = changed.compare([
        night('2026-02-01', { skew: 2, spike: 0 }),
        night('2026-02-02', { skew: 0, spike: 2 })
    ], options());
    assert.equal(result.overall.delta, 0);
    assert.deepEqual(result.components.slice(0, 2).map(value => [value.key, value.delta]), [['skew', -2], ['spike', 2]]);
});

test('zero baseline has no invented percentage and supports genuine zero-valued components', () => {
    const result = changed.compare([night('2026-02-01'), night('2026-02-02', { skew: 1 })], options());
    assert.equal(result.status, 'ok');
    assert.equal(result.overall.percent, null);
    assert.equal(result.overall.delta, 1);
});

test('missing, string, negative, NaN, and infinite scores are excluded rather than coerced to zero', () => {
    const invalidScores = [undefined, null, '0', -1, NaN, Infinity];
    const nights = [night('2026-02-01', { skew: 1 }), night('2026-02-02', { skew: 2 })];
    for (const value of invalidScores) {
        const invalid = night('2026-02-01');
        invalid.weightedGI.skew = value;
        nights.push(invalid);
    }
    const missingOverall = night('2026-02-01');
    delete missingOverall.weightedGI.overall;
    nights.push(missingOverall);
    nights.push(night('2026-02-01', {}, { weightedGI: null }));
    const result = changed.compare(nights, options());
    assert.equal(result.status, 'ok');
    assert.equal(result.baseline.count, 1);
    assert.equal(result.baseline.invalidExcluded, 8);
    assert.equal(result.overall.baseline, 1);
});

test('invalid durations and dates are excluded with honest accounting', () => {
    const nights = [night('2026-02-01'), night('2026-02-02')];
    for (const duration of [0, -1, Infinity, NaN, '8', undefined]) {
        nights.push(night('2026-02-01', {}, { duration }));
    }
    nights.push(night('2026-02-30'), night('invalid'), null);
    const result = changed.compare(nights, options());
    assert.equal(result.baseline.count, 1);
    assert.equal(result.baseline.invalidExcluded, 6);
    assert.ok(result.notes.some(note => /3 record\(s\) without a valid/.test(note)));
});

test('validates real ordered dates, inclusive overlap, input, and hour threshold', () => {
    const nights = [night('2026-02-01'), night('2026-02-02')];
    const invalidOptions = [
        options('2026-02-30'),
        options('2026-02-02', '2026-02-01'),
        options('2026-02-01', '2026-02-02', '2026-02-02', '2026-02-03'),
        options('2026-02-01', '2026-02-01', '2026-02-01'),
        { ...options(), minHours: -1 },
        { ...options(), minHours: Infinity },
        { ...options(), minHours: '4' },
        null
    ];
    for (const value of invalidOptions) assert.equal(changed.compare(nights, value).status, 'invalid');
    assert.equal(changed.compare(null, options()).status, 'invalid');
    const reverse = changed.compare(nights, options('2026-02-02', '2026-02-02', '2026-02-01'));
    assert.equal(reverse.status, 'ok');
});

test('empty periods preserve coverage metadata and return no invented comparisons', () => {
    const result = changed.compare([night('2026-02-01')], options());
    assert.equal(result.status, 'empty');
    assert.equal(result.baseline.count, 1);
    assert.equal(result.current.count, 0);
    assert.equal(result.current.overallMin, null);
    assert.equal(result.overall, null);
    assert.deepEqual(result.components, []);
    assert.deepEqual(result.settings, []);
});

test('means and changes retain numeric accuracy instead of rounding nightly facts', () => {
    const nights = [
        night('2026-02-01', { skew: 0.11 }),
        night('2026-02-02', { skew: 0.12 }),
        night('2026-02-03', { skew: 0.14 }),
        night('2026-02-04', { skew: 0.2 })
    ];
    const result = changed.compare(nights, options('2026-02-01', '2026-02-03', '2026-02-04'));
    close(result.overall.baseline, 0.37 / 3);
    close(result.overall.delta, 0.2 - 0.37 / 3);
    close(result.components[0].delta, result.overall.delta);
});

test('settings require exact-date provenance and support complete numeric strings and zero', () => {
    const nights = [
        night('2026-02-01', {}, { settingsReliable: true, ipap: '10', epap: 8, pressureSupport: 0 }),
        night('2026-02-02', {}, { settingsReliable: false, ipap: 100, epap: 100, pressureSupport: 100 }),
        night('2026-02-03', {}, { settingsReliable: true, ipap: '12', epap: '8.0', pressureSupport: '4' })
    ];
    const result = changed.compare(nights, options('2026-02-01', '2026-02-02', '2026-02-03'));
    assert.deepEqual(result.settings, [
        { key: 'ipap', label: 'IPAP', baseline: 10, current: 12, delta: 2, baselineCount: 1, currentCount: 1 },
        { key: 'pressureSupport', label: 'Pressure support', baseline: 0, current: 4, delta: 4, baselineCount: 1, currentCount: 1 }
    ]);
    assert.ok(result.notes.some(note => /uncertain settings/.test(note)));
    assert.ok(result.notes.some(note => /does not establish/.test(note)));
});

test('settings ignore blanks, partial numeric strings, negative/nonfinite values, and absent provenance', () => {
    for (const invalid of ['', ' ', 'N/A', '12 extra', -1, Infinity, NaN, null, true]) {
        const result = changed.compare([
            night('2026-02-01', {}, { settingsReliable: true, ipap: invalid }),
            night('2026-02-02', {}, { settingsReliable: true, ipap: 10 })
        ], options());
        assert.deepEqual(result.settings, []);
    }
    const noProvenance = changed.compare([
        night('2026-02-01', {}, { ipap: 8 }),
        night('2026-02-02', {}, { ipap: 12 })
    ], options());
    assert.deepEqual(noProvenance.settings, []);
});

test('settings changes are compared at one-decimal precision using equal-night means', () => {
    const result = changed.compare([
        night('2026-02-01', {}, { duration: 4, settingsReliable: true, ipap: 10, epap: 8.01 }),
        night('2026-02-02', {}, { duration: 12, settingsReliable: true, ipap: 12, epap: 8.03 }),
        night('2026-02-03', {}, { settingsReliable: true, ipap: 11.11, epap: 8.04 })
    ], options('2026-02-01', '2026-02-02', '2026-02-03'));
    assert.equal(result.settings.length, 1);
    assert.equal(result.settings[0].baseline, 11);
    assert.equal(result.settings[0].current, 11.1);
    assert.equal(result.settings[0].delta, 0.1);
    assert.equal(result.settings[0].baselineCount, 2);
});
