/*
 * Grounded comparisons of the analyzer's existing nightly Glasgow scores.
 * Sessions are already duration-weighted by groupByNight; periods give each
 * eligible night equal weight, matching the analyzer's summary statistics.
 */
(function (root, factory) {
    const dates = typeof module === 'object' && module.exports
        ? require('./DateRangeFilter.js')
        : root.GlasgowFileSelection;
    const api = factory(dates);

    if (typeof module === 'object' && module.exports) module.exports = api;
    root.GlasgowWhatChanged = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (dates) {
    'use strict';

    const COMPONENTS = [
        ['skew', 'Skew'],
        ['spike', 'Spike'],
        ['flatTop', 'Flat Top'],
        ['topHeavy', 'Top Heavy'],
        ['multiPeak', 'Multi Peak'],
        ['noPause', 'No Pause'],
        ['inspirRate', 'Inspir Rate'],
        ['multiBreath', 'Multi Breath'],
        ['ampVar', 'Variable Amp']
    ];
    const SETTINGS = [
        ['ipap', 'IPAP'],
        ['epap', 'EPAP'],
        ['pressureSupport', 'Pressure support']
    ];

    function getPresetRanges(nights, preset) {
        if (!Array.isArray(nights)) return null;
        // Anchor to the available dates before any duration/score exclusions.
        const available = [...new Set(nights
            .filter(night => night && dates.isISODate(night.date))
            .map(night => night.date))].sort();
        if (!available.length) return null;
        const latest = available[available.length - 1];

        if (preset === 'latest') {
            if (available.length < 2) return null;
            const previous = available[available.length - 2];
            return {
                baseline: { start: previous, end: previous },
                current: { start: latest, end: latest }
            };
        }

        if (preset !== '7' && preset !== '30') return null;
        const days = Number(preset);
        return {
            baseline: { start: dates.addDays(latest, -(days * 2 - 1)), end: dates.addDays(latest, -days) },
            current: { start: dates.addDays(latest, -(days - 1)), end: latest }
        };
    }

    function isRange(range) {
        return range && dates.isISODate(range.start) && dates.isISODate(range.end) && range.start <= range.end;
    }

    function isNonnegativeNumber(value) {
        return typeof value === 'number' && Number.isFinite(value) && value >= 0;
    }

    function hasCompleteScores(night) {
        return night.weightedGI && isNonnegativeNumber(night.weightedGI.overall) &&
            COMPONENTS.every(([key]) => isNonnegativeNumber(night.weightedGI[key]));
    }

    function settingNumber(value) {
        if (typeof value !== 'number' && typeof value !== 'string') return null;
        if (typeof value === 'string' && !value.trim()) return null;
        const numeric = Number(value);
        return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
    }

    function mean(values) {
        return values.reduce((total, value) => total + value / values.length, 0);
    }

    function describePeriod(nights, range, minHours) {
        const result = {
            start: range.start,
            end: range.end,
            count: 0,
            hours: 0,
            shortExcluded: 0,
            invalidExcluded: 0,
            dates: [],
            overallMin: null,
            overallMax: null
        };
        const included = [];

        nights.forEach(night => {
            if (!night || !dates.isISODate(night.date) || night.date < range.start || night.date > range.end) return;
            if (typeof night.duration !== 'number' || !Number.isFinite(night.duration) || night.duration <= 0 || !hasCompleteScores(night)) {
                result.invalidExcluded++;
            } else if (night.duration < minHours) {
                result.shortExcluded++;
            } else {
                included.push(night);
            }
        });

        result.count = included.length;
        result.hours = included.reduce((total, night) => total + night.duration, 0);
        result.dates = [...new Set(included.map(night => night.date))].sort();
        if (included.length) {
            result.overallMin = included.reduce((minimum, night) => Math.min(minimum, night.weightedGI.overall), Infinity);
            result.overallMax = included.reduce((maximum, night) => Math.max(maximum, night.weightedGI.overall), -Infinity);
        }
        return { result, included };
    }

    function calendarDays(range) {
        return Math.round((Date.parse(range.end + 'T00:00:00Z') - Date.parse(range.start + 'T00:00:00Z')) / 86400000) + 1;
    }

    function addPeriodNotes(notes, period, name, minHours) {
        if (period.count < 3) notes.push(`${name} includes fewer than 3 eligible nights; the average may be sensitive to a single night.`);
        if (period.shortExcluded) notes.push(`${name} excluded ${period.shortExcluded} night(s) shorter than ${minHours} hours.`);
        if (period.invalidExcluded) notes.push(`${name} excluded ${period.invalidExcluded} night(s) with incomplete scores or invalid recording duration.`);
        const expected = calendarDays(period);
        if (period.dates.length < expected) {
            notes.push(`${name} includes ${period.dates.length} of ${expected} calendar dates; gaps may reflect missing or excluded nights, so the window is partial.`);
        }
    }

    function compare(nights, options) {
        const emptyResult = { baseline: null, current: null, overall: null, components: [], settings: [], notes: [] };
        if (!Array.isArray(nights) || !options || !isRange(options.baseline) || !isRange(options.current)) {
            return { ...emptyResult, status: 'invalid', message: 'Choose valid, ordered start and end dates for both periods.' };
        }
        if (options.baseline.start <= options.current.end && options.current.start <= options.baseline.end) {
            return { ...emptyResult, status: 'invalid', message: 'Choose periods that do not overlap.' };
        }
        const minHours = options.minHours === undefined ? 0 : options.minHours;
        if (!isNonnegativeNumber(minHours)) {
            return { ...emptyResult, status: 'invalid', message: 'Minimum recording hours must be a finite, nonnegative number.' };
        }

        const baseline = describePeriod(nights, options.baseline, minHours);
        const current = describePeriod(nights, options.current, minHours);
        const notes = [];
        const undated = nights.filter(night => !night || !dates.isISODate(night.date)).length;
        if (undated) notes.push(`${undated} record(s) without a valid sleep-night date could not be assigned to either period.`);
        addPeriodNotes(notes, baseline.result, 'Reference period', minHours);
        addPeriodNotes(notes, current.result, 'Comparison period', minHours);
        const result = { ...emptyResult, baseline: baseline.result, current: current.result, notes };

        if (!baseline.result.count || !current.result.count) {
            return { ...result, status: 'empty', message: 'Both periods need at least one eligible night. Adjust the date ranges or recording-hours filter.' };
        }

        const baselineOverall = mean(baseline.included.map(night => night.weightedGI.overall));
        const currentOverall = mean(current.included.map(night => night.weightedGI.overall));
        const delta = currentOverall - baselineOverall;
        result.overall = {
            baseline: baselineOverall,
            current: currentOverall,
            delta,
            percent: baselineOverall === 0 ? null : delta / baselineOverall * 100
        };
        result.components = COMPONENTS.map(([key, label]) => {
            const before = mean(baseline.included.map(night => night.weightedGI[key]));
            const after = mean(current.included.map(night => night.weightedGI[key]));
            return { key, label, baseline: before, current: after, delta: after - before };
        }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

        notes.push(`Reference period nightly Glasgow Index ranged from ${baseline.result.overallMin.toFixed(2)} to ${baseline.result.overallMax.toFixed(2)}; this describes observed variation, not statistical significance.`);
        let incompleteSettings = false;
        SETTINGS.forEach(([key, label]) => {
            const extract = group => group.included
                .filter(night => night.settingsReliable === true)
                .map(night => settingNumber(night[key]))
                .filter(value => value !== null);
            const beforeValues = extract(baseline);
            const afterValues = extract(current);
            if (beforeValues.length < baseline.result.count || afterValues.length < current.result.count) incompleteSettings = true;
            if (!beforeValues.length || !afterValues.length) return;
            const before = Math.round(mean(beforeValues) * 10) / 10;
            const after = Math.round(mean(afterValues) * 10) / 10;
            if (before === after) return;
            result.settings.push({
                key,
                label,
                baseline: before,
                current: after,
                delta: Math.round((after - before) * 10) / 10,
                baselineCount: beforeValues.length,
                currentCount: afterValues.length
            });
        });
        if (incompleteSettings) {
            notes.push('Settings comparisons use only nights with exact-date settings matches and valid numeric values; missing or uncertain settings were excluded.');
        }
        if (result.settings.length) {
            notes.push('Settings differences were observed in the selected periods; this comparison does not establish their effect on Glasgow Index scores.');
        }

        return { ...result, status: 'ok' };
    }

    return { getPresetRanges, compare };
}));
