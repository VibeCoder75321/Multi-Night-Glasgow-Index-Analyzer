/* Browser UI for the local, deterministic nightly comparison engine. */
(function (root) {
    'use strict';

    let nights = [];
    let bound = false;
    const fields = {
        baseline: ['changeBaselineStart', 'changeBaselineEnd'],
        current: ['changeCurrentStart', 'changeCurrentEnd']
    };

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function number(value, digits = 2) {
        return value.toFixed(digits);
    }

    function signed(value) {
        const rounded = Number(value.toFixed(2));
        return `${rounded > 0 ? '+' : ''}${number(rounded)}`;
    }

    function changeText(value) {
        return Number(value.toFixed(2)) === 0 ? 'change less than 0.01' : signed(value);
    }

    function rangeText(period) {
        return period.start === period.end ? period.start : `${period.start} to ${period.end}`;
    }

    function coverageText(label, period) {
        return `${label}: ${rangeText(period)} · ${period.count} night${period.count === 1 ? '' : 's'}, ${number(period.hours, 1)} recorded hours`;
    }

    function readRanges() {
        const ranges = {};
        Object.entries(fields).forEach(([key, ids]) => {
            ranges[key] = {
                start: document.getElementById(ids[0]).value,
                end: document.getElementById(ids[1]).value
            };
        });
        return ranges;
    }

    function fillRanges(ranges) {
        if (!ranges) return;
        Object.entries(fields).forEach(([key, ids]) => {
            document.getElementById(ids[0]).value = ranges[key].start;
            document.getElementById(ids[1]).value = ranges[key].end;
        });
    }

    function addList(output, heading, lines) {
        if (!lines.length) return;
        output.appendChild(element('h4', heading));
        const list = element('ul');
        lines.forEach(line => list.appendChild(element('li', line)));
        output.appendChild(list);
    }

    function renderEvidence(output, result) {
        const details = element('details');
        details.appendChild(element('summary', 'Show all comparison values and included nights'));
        const wrapper = element('div', undefined, 'change-evidence');
        const table = element('table');
        table.appendChild(element('caption', 'Mean nightly Glasgow Index scores'));
        const head = element('thead');
        const header = element('tr');
        ['Metric', 'Reference', 'Comparison', 'Change'].forEach(text => header.appendChild(element('th', text)));
        head.appendChild(header);
        table.appendChild(head);
        const body = element('tbody');
        [{label: 'Overall GI', ...result.overall}, ...result.components].forEach(metric => {
            const row = element('tr');
            const name = element('th', metric.label);
            name.scope = 'row';
            row.appendChild(name);
            [number(metric.baseline), number(metric.current), signed(metric.delta)].forEach(text => row.appendChild(element('td', text)));
            body.appendChild(row);
        });
        table.appendChild(body);
        wrapper.appendChild(table);
        details.appendChild(wrapper);
        details.appendChild(element('p', `Reference nights: ${result.baseline.dates.join(', ')}.`, 'change-method'));
        details.appendChild(element('p', `Comparison nights: ${result.current.dates.join(', ')}.`, 'change-method'));
        output.appendChild(details);
    }

    function render() {
        const output = document.getElementById('changeOutput');
        const preset = document.getElementById('changePreset').value;
        document.getElementById('changeCustomRanges').hidden = preset !== 'custom';
        output.replaceChildren();
        const ranges = preset === 'custom' ? readRanges() : root.GlasgowWhatChanged.getPresetRanges(nights, preset);
        if (!ranges) {
            output.appendChild(element('p', 'Analyze at least two dated sleep nights to compare changes.', 'change-empty'));
            return;
        }
        if (preset !== 'custom') fillRanges(ranges);
        const result = root.GlasgowWhatChanged.compare(nights, {
            ...ranges,
            minHours: document.getElementById('changeExcludeShort').checked ? 4 : 0
        });
        if (result.baseline && result.current) {
            output.appendChild(element('p', coverageText('Reference', result.baseline), 'change-coverage'));
            output.appendChild(element('p', coverageText('Comparison', result.current), 'change-coverage'));
        }
        if (result.status !== 'ok') {
            output.appendChild(element('p', result.message, 'change-empty'));
            addList(output, 'Comparison notes', result.notes || []);
            return;
        }

        const overall = result.overall;
        const delta = Number(overall.delta.toFixed(2));
        let headline;
        if (number(overall.baseline) === number(overall.current)) {
            headline = `Both period averages rounded to an overall GI of ${number(overall.current)}.`;
        } else if (delta === 0) {
            headline = `Overall GI was ${overall.delta < 0 ? 'lower' : 'higher'} by less than 0.01, from ${number(overall.baseline)} to ${number(overall.current)}.`;
        } else {
            const percent = overall.percent === null ? '' : ` (${number(Math.abs(overall.percent), 1)}%)`;
            headline = `Overall GI was ${delta < 0 ? 'lower' : 'higher'} by ${number(Math.abs(delta))}${percent}, from ${number(overall.baseline)} to ${number(overall.current)}.`;
        }
        output.appendChild(element('p', headline, 'change-headline'));
        const shifts = result.components.filter(metric => number(metric.baseline) !== number(metric.current)).slice(0, 3);
        addList(output, 'Largest component changes', shifts.map(metric =>
            `${metric.label} ${metric.delta < 0 ? 'fell' : 'rose'} from ${number(metric.baseline)} to ${number(metric.current)} (${changeText(metric.delta)}).`
        ));
        if (!shifts.length) output.appendChild(element('p', 'No component changed to two decimal places.'));

        addList(output, 'Recorded pressure differences', result.settings.map(setting =>
            `${setting.label}: ${number(setting.baseline, 1)} → ${number(setting.current, 1)} cmH₂O (reference: ${setting.baselineCount}/${result.baseline.count} nights; comparison: ${setting.currentCount}/${result.current.count} nights).`
        ));
        if (result.settings.length) {
            output.appendChild(element('p', 'These are differences in recorded pressure settings. They do not establish what caused the GI change.', 'change-method'));
        }
        addList(output, 'Comparison notes', result.notes);
        renderEvidence(output, result);
        output.appendChild(element('p', 'Each included night has equal weight; sessions within a night retain their duration weighting. Lower GI means fewer detected flow-limitation patterns. These differences describe the analyzed recordings.', 'change-method'));
        const links = element('p', undefined, 'change-method');
        [['View GI trend', '#giTrendsSection'], ['View components', '#giComponentsSection'], ['View nightly results', '#resultsTable']].forEach(([label, href], index) => {
            if (index) links.appendChild(document.createTextNode(' · '));
            const link = element('a', label);
            link.href = href;
            links.appendChild(link);
        });
        output.appendChild(links);
    }

    function initialize(data) {
        nights = data.slice();
        // Re-analysis resets the selection so an old custom range cannot silently
        // describe an entirely new set of uploaded recordings.
        document.getElementById('changePreset').value = 'latest';
        Object.values(fields).flat().forEach(id => { document.getElementById(id).value = ''; });
        fillRanges(root.GlasgowWhatChanged.getPresetRanges(nights, 'latest'));
        if (!bound) {
            ['changePreset', 'changeExcludeShort', ...Object.values(fields).flat()].forEach(id => {
                document.getElementById(id).addEventListener('change', render);
            });
            bound = true;
        }
        render();
    }

    root.GlasgowWhatChangedPanel = { initialize };
}(window));
