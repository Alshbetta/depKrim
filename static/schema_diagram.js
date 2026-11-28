const schemaDialog = document.getElementById('schemaDiagram');
const schemaViewport = document.getElementById('schemaDiagramViewport');
const schemaSvg = document.getElementById('schemaDiagramSvg');
const schemaTablePicker = document.getElementById('schemaDiagramTable');
const schemaNeighbors = document.getElementById('schemaDiagramNeighbors');
const schemaDetails = document.getElementById('schemaDiagramDetails');
const schemaStatus = document.getElementById('schemaDiagramStatus');
const schemaRefresh = document.getElementById('schemaDiagramRefresh');
const schemaZoomReset = document.getElementById('schemaZoomReset');
const graphSearch = document.getElementById('schemaGraphSearch');
let diagramTables = null;
let diagramSource = '';
let diagramError = '';
let diagramSelected = '';
let graphNodes = new Map();
let graphLinks = [];
let graphLayer = null;
let graphCamera = {x: 0, y: 0, zoom: 1};
let graphDrag = null;

function svgElement(tag, attributes, label) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (label !== undefined) element.textContent = label;
    return element;
}

function resetSchemaDiagram() {
    schemaDialog.classList.add('hidden');
    diagramTables = null;
    diagramSource = '';
    diagramError = '';
    diagramSelected = '';
    graphNodes.clear();
    graphLinks = [];
    graphLayer = null;
    graphDrag = null;
    schemaSvg.replaceChildren();
    schemaDetails.replaceChildren();
    schemaTablePicker.replaceChildren();
    graphSearch.value = '';
    schemaNeighbors.checked = false;
    graphCamera = {x: 0, y: 0, zoom: 1};
}

function updateSchemaDiagram(tables, source, error = '') {
    if (diagramSource !== source) {
        graphNodes.clear();
        diagramSelected = '';
        schemaNeighbors.checked = false;
        graphSearch.value = '';
    }
    diagramTables = tables;
    diagramSource = source;
    diagramError = error;
    if (!schemaDialog.classList.contains('hidden')) {
        renderSchemaDiagram();
        requestAnimationFrame(fitSchemaDiagram);
    }
}

// Deterministic initial layout. Coordinates remain stable during selection and dragging.
function layoutGraph(names, links) {
    const points = names.map((name, i) => {
        const old = graphNodes.get(name);
        const radius = 90 * Math.sqrt(i);
        return {name, x: old?.x ?? Math.cos(i * 2.4) * radius,
            y: old?.y ?? Math.sin(i * 2.4) * radius};
    });
    if (points.every(point => graphNodes.has(point.name))) return points;
    const byName = new Map(points.map(point => [point.name, point]));
    for (let step = 0; step < 180; step++) {
        const forces = new Map(points.map(point => [point.name, {x: 0, y: 0}]));
        for (let i = 0; i < points.length; i++) {
            for (let j = i + 1; j < points.length; j++) {
                const a = points[i], b = points[j];
                const dx = a.x - b.x, dy = a.y - b.y;
                const distance = Math.max(1, Math.hypot(dx, dy));
                const push = Math.min(12, 14000 / (distance * distance));
                forces.get(a.name).x += dx / distance * push;
                forces.get(a.name).y += dy / distance * push;
                forces.get(b.name).x -= dx / distance * push;
                forces.get(b.name).y -= dy / distance * push;
            }
        }
        for (const link of links) {
            const a = byName.get(link.source), b = byName.get(link.target);
            if (a === b) continue;
            const dx = b.x - a.x, dy = b.y - a.y;
            const distance = Math.max(1, Math.hypot(dx, dy));
            const pull = (distance - 200) * .012;
            forces.get(a.name).x += dx / distance * pull;
            forces.get(a.name).y += dy / distance * pull;
            forces.get(b.name).x -= dx / distance * pull;
            forces.get(b.name).y -= dy / distance * pull;
        }
        for (const point of points) {
            const force = forces.get(point.name);
            point.x += Math.max(-12, Math.min(12, force.x));
            point.y += Math.max(-12, Math.min(12, force.y));
        }
    }
    return points;
}

function renderSchemaDiagram() {
    const entries = Object.entries(diagramTables ?? {});
    const names = new Set(entries.map(([name]) => name));
    if (!names.has(diagramSelected)) diagramSelected = '';
    graphLinks = [];
    for (const [name, info] of entries) {
        for (const fk of info.foreign_keys ?? []) {
            if (names.has(fk.table)) graphLinks.push({source: name, target: fk.table, fk});
        }
    }
    const points = layoutGraph([...names], graphLinks);
    graphNodes = new Map(points.map(point => [point.name, point]));
    schemaSvg.replaceChildren();
    const defs = svgElement('defs', {});
    const marker = svgElement('marker', {id: 'graphArrow', viewBox: '0 0 10 10',
        refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto'});
    marker.append(svgElement('path', {d: 'M0 0 L10 5 L0 10Z', class: 'graph-arrow'}));
    defs.append(marker);
    graphLayer = svgElement('g', {});
    schemaSvg.append(defs, graphLayer);
    for (const link of graphLinks) {
        link.group = svgElement('g', {class: 'graph-link'});
        link.path = svgElement('path', {class: 'graph-line', 'marker-end': 'url(#graphArrow)'});
        link.label = svgElement('text', {class: 'graph-link-label', 'text-anchor': 'middle'});
        link.label.textContent = link.fk.columns.join(', ') + ' → ' + link.fk.referred_columns.join(', ');
        link.group.append(link.path, link.label,
            svgElement('title', {}, link.source + ' (' + link.fk.columns.join(', ') +
                ') → ' + link.target + ' (' + link.fk.referred_columns.join(', ') + ')'));
        graphLayer.append(link.group);
    }
    schemaTablePicker.replaceChildren(new Option('Все таблицы', ''));
    entries.forEach(([name, info], index) => {
        const node = graphNodes.get(name);
        node.option = String(index);
        const option = new Option(name, node.option);
        option.dataset.table = name;
        schemaTablePicker.add(option);
        node.group = svgElement('g', {class: 'graph-node', tabindex: 0,
            role: 'button', 'aria-label': 'Таблица ' + name, 'data-table': name});
        node.group.append(svgElement('circle', {r: 26, class: 'graph-node-ring'}),
            svgElement('rect', {x: -10, y: -9, width: 20, height: 18, rx: 2, class: 'graph-table-icon'}),
            svgElement('path', {d: 'M-10 -3H10 M-3 -9V9', class: 'graph-table-icon'}));
        const label = svgElement('text', {y: 47, 'text-anchor': 'middle', class: 'graph-node-label'}, name);
        node.group.append(label, svgElement('title', {}, name + ' · ' + info.columns.length + ' полей'));
        node.group.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectGraphTable(name);
            }
        });
        graphLayer.append(node.group);
    });
    schemaNeighbors.disabled = !diagramSelected;
    document.getElementById('schemaDiagramSource').textContent = diagramSource;
    updateGraphGeometry();
    applyGraphSelection();
    applyGraphCamera();
}

function updateGraphGeometry() {
    for (const node of graphNodes.values()) node.group.setAttribute('transform', 'translate(' + node.x + ' ' + node.y + ')');
    const lanes = new Map();
    for (const link of graphLinks) {
        const a = graphNodes.get(link.source), b = graphNodes.get(link.target);
        const pair = JSON.stringify([link.source, link.target].sort());
        const lane = lanes.get(pair) ?? 0;
        lanes.set(pair, lane + 1);
        if (a === b) {
            link.path.setAttribute('d', 'M' + (a.x - 16) + ' ' + (a.y - 20) +
                ' C' + (a.x - 80) + ' ' + (a.y - 110) + ' ' + (a.x + 80) + ' ' +
                (a.y - 110) + ' ' + (a.x + 16) + ' ' + (a.y - 20));
            link.label.setAttribute('x', a.x);
            link.label.setAttribute('y', a.y - 85);
        } else {
            const dx = b.x - a.x, dy = b.y - a.y;
            const length = Math.max(1, Math.hypot(dx, dy));
            const bend = lane * 24;
            const mx = (a.x + b.x) / 2 - dy / length * bend;
            const my = (a.y + b.y) / 2 + dx / length * bend;
            const startAngle = Math.atan2(my - a.y, mx - a.x);
            const endAngle = Math.atan2(b.y - my, b.x - mx);
            const sx = a.x + Math.cos(startAngle) * 28, sy = a.y + Math.sin(startAngle) * 28;
            const tx = b.x - Math.cos(endAngle) * 29, ty = b.y - Math.sin(endAngle) * 29;
            link.path.setAttribute('d', 'M' + sx + ' ' + sy + ' Q' + mx + ' ' + my + ' ' + tx + ' ' + ty);
            link.label.setAttribute('x', (sx + 2 * mx + tx) / 4);
            link.label.setAttribute('y', (sy + 2 * my + ty) / 4 - 8);
        }
    }
}

function applyGraphCamera() {
    if (!graphLayer) return;
    graphLayer.setAttribute('transform', 'translate(' + graphCamera.x + ' ' + graphCamera.y +
        ') scale(' + graphCamera.zoom + ')');
    schemaZoomReset.textContent = Math.round(graphCamera.zoom * 100) + '%';
    // Keep table names readable when zooming out.
    for (const node of graphNodes.values()) {
        node.group.querySelector('.graph-node-label').style.fontSize =
            Math.max(13, 11 / graphCamera.zoom) + 'px';
    }
    schemaSvg.classList.toggle('graph-detailed', graphCamera.zoom >= 1.1);
}

function zoomGraph(zoom, anchorX = schemaViewport.clientWidth / 2, anchorY = schemaViewport.clientHeight / 2) {
    const next = Math.max(.15, Math.min(3, zoom));
    const ratio = next / graphCamera.zoom;
    graphCamera.x = anchorX - (anchorX - graphCamera.x) * ratio;
    graphCamera.y = anchorY - (anchorY - graphCamera.y) * ratio;
    graphCamera.zoom = next;
    applyGraphCamera();
}

function fitSchemaDiagram() {
    const nodes = [...graphNodes.values()].filter(node => !node.group.classList.contains('graph-hidden'));
    if (!nodes.length || !schemaViewport.clientWidth) return;
    const left = Math.min(...nodes.map(n => n.x - Math.max(65, n.name.length * 4)));
    const right = Math.max(...nodes.map(n => n.x + Math.max(65, n.name.length * 4)));
    const top = Math.min(...nodes.map(n => n.y - 100));
    const bottom = Math.max(...nodes.map(n => n.y + 75));
    graphCamera.zoom = Math.max(.15, Math.min(1.3, (schemaViewport.clientWidth - 60) / (right - left),
        (schemaViewport.clientHeight - 50) / (bottom - top)));
    graphCamera.x = schemaViewport.clientWidth / 2 - (left + right) / 2 * graphCamera.zoom;
    graphCamera.y = schemaViewport.clientHeight / 2 - (top + bottom) / 2 * graphCamera.zoom;
    applyGraphCamera();
}

function selectGraphTable(name, center = false) {
    diagramSelected = graphNodes.has(name) ? name : '';
    schemaNeighbors.disabled = !diagramSelected;
    if (!diagramSelected) schemaNeighbors.checked = false;
    applyGraphSelection();
    if (schemaNeighbors.checked) requestAnimationFrame(fitSchemaDiagram);
    else if (center && diagramSelected) {
        const node = graphNodes.get(diagramSelected);
        graphCamera.x = schemaViewport.clientWidth / 2 - node.x * graphCamera.zoom;
        graphCamera.y = schemaViewport.clientHeight / 2 - node.y * graphCamera.zoom;
        applyGraphCamera();
    }
}

function applyGraphSelection() {
    const neighbors = new Set([diagramSelected]);
    for (const link of graphLinks) {
        if (link.source === diagramSelected || link.target === diagramSelected) {
            neighbors.add(link.source);
            neighbors.add(link.target);
        }
    }
    const search = graphSearch.value.trim().toLocaleLowerCase();
    let shown = 0, matches = 0;
    for (const [name, node] of graphNodes) {
        const selected = name === diagramSelected;
        const visible = !schemaNeighbors.checked || neighbors.has(name);
        const match = !search || name.toLocaleLowerCase().includes(search);
        node.group.classList.toggle('graph-selected', selected);
        node.group.classList.toggle('graph-hidden', !visible);
        node.group.classList.toggle('graph-muted', !match || (Boolean(diagramSelected) && !neighbors.has(name)));
        node.group.classList.toggle('graph-match', Boolean(search) && match);
        node.group.setAttribute('aria-pressed', String(selected));
        node.group.setAttribute('tabindex', visible ? '0' : '-1');
        if (visible) shown++;
        if (match) matches++;
    }
    for (const link of graphLinks) {
        const related = link.source === diagramSelected || link.target === diagramSelected;
        link.group.classList.toggle('graph-highlighted', related);
        link.group.classList.toggle('graph-muted', Boolean(diagramSelected) && !related);
        link.group.classList.toggle('graph-hidden', schemaNeighbors.checked &&
            !(neighbors.has(link.source) && neighbors.has(link.target)));
    }
    schemaTablePicker.value = graphNodes.get(diagramSelected)?.option ?? '';
    schemaStatus.textContent = diagramError || (!graphNodes.size ? 'В схеме нет таблиц.' :
        'Таблицы: ' + shown + ' из ' + graphNodes.size + ' · Связи: ' +
        graphLinks.filter(link => !link.group.classList.contains('graph-hidden')).length +
        (search ? ' · Найдено: ' + matches : ''));
    renderGraphInspector();
}

function renderGraphInspector() {
    schemaDetails.replaceChildren();
    if (!diagramSelected) {
        const title = document.createElement('h3');
        title.textContent = 'Таблицы и связи';
        const note = document.createElement('p');
        note.textContent = 'Выберите узел, чтобы увидеть поля и внешние ключи таблицы.';
        schemaDetails.append(title, note);
        return;
    }
    const info = diagramTables[diagramSelected];
    const title = document.createElement('h3');
    title.textContent = diagramSelected;
    const list = document.createElement('div');
    list.className = 'graph-field-list';
    const foreign = new Set((info.foreign_keys ?? []).flatMap(key => key.columns));
    for (const column of info.columns) {
        const row = document.createElement('div');
        row.className = 'graph-inspector-field';
        for (const text of [column.name, column.type || '—',
            [column.pk ? 'PK' : '', foreign.has(column.name) ? 'FK' : ''].filter(Boolean).join('/')]) {
            const span = document.createElement('span');
            span.textContent = text;
            row.append(span);
        }
        list.append(row);
    }
    schemaDetails.append(title, list);
    const heading = document.createElement('h4');
    heading.textContent = 'Связанные таблицы';
    schemaDetails.append(heading);
    const related = graphLinks.filter(link => link.source === diagramSelected || link.target === diagramSelected);
    if (!related.length) {
        const note = document.createElement('p');
        note.textContent = 'Внешние ключи к другим таблицам не заданы.';
        schemaDetails.append(note);
    }
    for (const link of related) {
        const target = link.source === diagramSelected ? link.target : link.source;
        const button = document.createElement('button');
        button.className = 'graph-relation-button';
        button.textContent = link.source + '.' + link.fk.columns.join(', ') + ' → ' +
            link.target + '.' + link.fk.referred_columns.join(', ');
        button.addEventListener('click', () => selectGraphTable(target, true));
        schemaDetails.append(button);
    }
}

function graphPoint(event) {
    const rect = schemaSvg.getBoundingClientRect();
    return {x: event.clientX - rect.left, y: event.clientY - rect.top};
}

schemaSvg.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const node = event.target.closest('[data-table]');
    graphDrag = {pointerId: event.pointerId, node: node?.dataset.table,
        start: graphPoint(event), previous: graphPoint(event), moved: false};
    schemaSvg.setPointerCapture(event.pointerId);
    schemaViewport.classList.add('graph-dragging');
    event.preventDefault();
});
schemaSvg.addEventListener('pointermove', event => {
    if (!graphDrag || event.pointerId !== graphDrag.pointerId) return;
    const point = graphPoint(event);
    if (Math.hypot(point.x - graphDrag.start.x, point.y - graphDrag.start.y) > 4) graphDrag.moved = true;
    if (!graphDrag.moved) return;
    const dx = point.x - graphDrag.previous.x, dy = point.y - graphDrag.previous.y;
    if (graphDrag.node) {
        const node = graphNodes.get(graphDrag.node);
        node.x += dx / graphCamera.zoom;
        node.y += dy / graphCamera.zoom;
        updateGraphGeometry();
    } else {
        graphCamera.x += dx;
        graphCamera.y += dy;
        applyGraphCamera();
    }
    graphDrag.previous = point;
});
schemaSvg.addEventListener('pointerup', event => {
    if (!graphDrag || event.pointerId !== graphDrag.pointerId) return;
    if (!graphDrag.moved) selectGraphTable(graphDrag.node ?? '');
    graphDrag = null;
    schemaViewport.classList.remove('graph-dragging');
});
schemaSvg.addEventListener('lostpointercapture', () => {
    graphDrag = null;
    schemaViewport.classList.remove('graph-dragging');
});
schemaViewport.addEventListener('wheel', event => {
    event.preventDefault();
    const point = graphPoint(event);
    zoomGraph(graphCamera.zoom * Math.exp(-event.deltaY * .0015), point.x, point.y);
}, {passive: false});
schemaViewport.addEventListener('keydown', event => {
    if (event.key === '0') { event.preventDefault(); fitSchemaDiagram(); }
    if (event.key === 'Escape') selectGraphTable('');
    if (event.key === '+' || event.key === '=') zoomGraph(graphCamera.zoom * 1.2);
    if (event.key === '-') zoomGraph(graphCamera.zoom / 1.2);
});

function openSchemaDiagram() {
    switchTab('diagram');
    renderSchemaDiagram();
    requestAnimationFrame(fitSchemaDiagram);
}
document.getElementById('schemaDiagramButton').addEventListener('click', openSchemaDiagram);
document.getElementById('schemaDiagramClose').addEventListener('click', () => switchTab('queries'));
document.getElementById('schemaDiagramFit').addEventListener('click', fitSchemaDiagram);
schemaTablePicker.addEventListener('change', () => selectGraphTable(schemaTablePicker.selectedOptions[0]?.dataset.table ?? '', true));
schemaNeighbors.addEventListener('change', () => { applyGraphSelection(); fitSchemaDiagram(); });
graphSearch.addEventListener('input', applyGraphSelection);
graphSearch.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const found = [...graphNodes.keys()].find(name => name.toLocaleLowerCase().includes(graphSearch.value.trim().toLocaleLowerCase()));
    if (found) selectGraphTable(found, true);
});
document.getElementById('schemaZoomOut').addEventListener('click', () => zoomGraph(graphCamera.zoom / 1.2));
document.getElementById('schemaZoomIn').addEventListener('click', () => zoomGraph(graphCamera.zoom * 1.2));
schemaZoomReset.addEventListener('click', () => zoomGraph(1));
schemaRefresh.addEventListener('click', async () => {
    schemaRefresh.disabled = true;
    try { await loadSchema(true); }
    finally { schemaRefresh.disabled = false; }
});
const schemaFullscreen = document.getElementById('schemaFullscreen');
schemaFullscreen.hidden = !document.fullscreenEnabled;
schemaFullscreen.addEventListener('click', async () => {
    try {
        if (document.fullscreenElement === schemaDialog) await document.exitFullscreen();
        else await schemaDialog.requestFullscreen();
    } catch {
        schemaStatus.textContent = 'Браузер не разрешил полноэкранный режим.';
    }
});
document.addEventListener('fullscreenchange', () => {
    schemaFullscreen.textContent = document.fullscreenElement === schemaDialog ? 'Свернуть' : 'На весь экран';
    if (!schemaDialog.classList.contains('hidden')) requestAnimationFrame(fitSchemaDiagram);
});
new ResizeObserver(() => {
    if (!schemaDialog.classList.contains('hidden') && !graphDrag) fitSchemaDiagram();
}).observe(schemaViewport);
