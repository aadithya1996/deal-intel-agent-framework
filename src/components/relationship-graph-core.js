import * as d3 from 'd3';

const VIEWBOX = { width: 580, height: 460 };

const STATUS_COLORS = {
  champion: { bg: 'var(--color-background-success)', stroke: 'var(--color-border-success)', text: 'var(--color-text-success)', sub: 'var(--color-text-success)' },
  'at-risk': { bg: 'var(--color-background-warning)', stroke: 'var(--color-border-warning)', text: 'var(--color-text-warning)', sub: 'var(--color-text-warning)' },
  ghosting: { bg: 'var(--color-background-danger)', stroke: 'var(--color-border-danger)', text: 'var(--color-text-danger)', sub: 'var(--color-text-danger)' },
  neutral: { bg: 'var(--color-background-gray)', stroke: 'var(--color-border-gray)', text: 'var(--color-text-primary)', sub: 'var(--color-text-secondary)' },
  unengaged: { bg: 'var(--color-background-gray)', stroke: 'var(--color-border-gray)', text: 'var(--color-text-primary)', sub: 'var(--color-text-secondary)' },
};

export function normalizeGraphNodes(nodes = []) {
  return nodes.map((n) => ({
    id: n.id,
    name: n.name,
    title: n.title,
    status: n.status || 'neutral',
    heatScore: Number(n.heatScore ?? n.heat_score ?? 0),
    x: n.x ?? n.graph_x,
    y: n.y ?? n.graph_y,
    seniority: n.seniority,
    department: n.department,
    note: n.note,
    labels: Array.isArray(n.labels) ? n.labels : [],
    lastTouchpoint: n.lastTouchpoint ?? n.last_touchpoint,
    ib: n.ib ?? n.ib_ratio,
    ob: n.ob ?? n.ob_ratio,
  })).filter((n) => n.x != null && n.y != null);
}

export function normalizeGraphLinks(links = []) {
  return links.map((l) => ({
    source: l.source,
    target: l.target,
    strength: l.strength,
    dashed: l.dashed ?? l.is_dashed ?? false,
    color: l.color,
  }));
}

function nodeRadius(node) {
  if (node.seniority === 'C-suite') return 28;
  if (node.seniority === 'VP') return 24;
  if (node.seniority === 'Director') return 22;
  return 20;
}

function isEconomicBuyer(node) {
  return node.title?.includes('CFO')
    || node.labels?.some((l) => /economic buyer/i.test(l));
}

export class RelationshipGraphRenderer {
  constructor(svgId, { onSelectNode, resetZoomBtnId, scenarioDealId = null } = {}) {
    this.svgId = svgId;
    this.onSelectNode = onSelectNode;
    this.resetZoomBtnId = resetZoomBtnId;
    this.scenarioDealId = scenarioDealId;
    this.selectedNodeId = null;
    this.nodes = [];
    this.links = [];
    this.initialized = false;
  }

  init() {
    if (this.initialized) return;
    this.svg = d3.select(`#${this.svgId}`);
    if (this.svg.empty()) return;

    this.svg.attr('viewBox', `0 0 ${VIEWBOX.width} ${VIEWBOX.height}`);
    this.svg.attr('preserveAspectRatio', 'xMidYMid meet');

    this.zoom = d3.zoom()
      .scaleExtent([0.1, 5])
      .on('zoom', (event) => {
        if (this.innerGroup) {
          this.innerGroup.attr('transform', event.transform);
        }
      });
    this.svg.call(this.zoom);

    if (this.resetZoomBtnId) {
      const resetBtn = document.getElementById(this.resetZoomBtnId);
      if (resetBtn && !resetBtn.dataset.graphBound) {
        resetBtn.dataset.graphBound = '1';
        resetBtn.addEventListener('click', () => {
          this.svg.transition().duration(750).call(this.zoom.transform, d3.zoomIdentity);
        });
      }
    }

    this.initialized = true;
  }

  setData(nodes, links, { scenarioDealId } = {}) {
    if (scenarioDealId !== undefined) this.scenarioDealId = scenarioDealId;
    this.nodes = normalizeGraphNodes(nodes);
    this.links = normalizeGraphLinks(links);
    this.init();
    this.render();
  }

  selectNode(nodeId) {
    this.selectedNodeId = nodeId;
    this.render();
    const node = this.nodes.find((n) => n.id === nodeId);
    if (node && this.onSelectNode) {
      this.onSelectNode(node);
    }
  }

  render() {
    if (!this.initialized) this.init();
    if (!this.svg || this.svg.empty()) return;

    this.svg.selectAll('*').remove();

    const transform = d3.zoomTransform(this.svg.node());
    this.innerGroup = this.svg.append('g').attr('transform', transform);

    this.drawAxesAndZones(this.innerGroup);
    this.drawScenarioOverlays(this.innerGroup);
    this.drawLinks(this.innerGroup);
    this.drawNodes(this.innerGroup);
    this.drawLegend(this.svg);
  }

  drawAxesAndZones(g) {
    const defs = g.append('defs');

    defs.append('marker')
      .attr('id', `${this.svgId}-arrow`)
      .attr('viewBox', '0 0 10 10')
      .attr('refX', 20)
      .attr('refY', 5)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto-start-reverse')
      .append('path')
      .attr('d', 'M 0 0 L 10 5 L 0 10 z')
      .attr('fill', 'var(--color-border-primary)');

    g.append('line')
      .attr('x1', 40).attr('y1', 20)
      .attr('x2', 40).attr('y2', 410)
      .attr('stroke', 'var(--color-border-tertiary)')
      .attr('stroke-width', 1);

    g.append('line')
      .attr('x1', 40).attr('y1', 410)
      .attr('x2', 550).attr('y2', 410)
      .attr('stroke', 'var(--color-border-tertiary)')
      .attr('stroke-width', 1);

    g.append('line')
      .attr('x1', 295).attr('y1', 20)
      .attr('x2', 295).attr('y2', 410)
      .attr('stroke', 'var(--color-border-tertiary)')
      .attr('stroke-width', 0.5)
      .attr('stroke-dasharray', '4 4');

    g.append('text')
      .attr('x', 20).attr('y', 215)
      .attr('font-size', 9)
      .attr('fill', 'var(--color-text-tertiary)')
      .attr('text-anchor', 'middle')
      .attr('transform', 'rotate(-90, 20, 215)')
      .attr('font-weight', '600')
      .text('SENIORITY ↑');

    g.append('text')
      .attr('x', 45).attr('y', 425)
      .attr('font-size', 9)
      .attr('fill', 'var(--color-text-tertiary)')
      .text('← hostile');

    g.append('text')
      .attr('x', 295).attr('y', 425)
      .attr('font-size', 9)
      .attr('fill', 'var(--color-text-tertiary)')
      .attr('text-anchor', 'middle')
      .text('neutral');

    g.append('text')
      .attr('x', 545).attr('y', 425)
      .attr('font-size', 9)
      .attr('fill', 'var(--color-text-tertiary)')
      .attr('text-anchor', 'end')
      .text('champion →');

    [
      { y: 70, name: 'C-suite' },
      { y: 190, name: 'VP' },
      { y: 300, name: 'Director' },
      { y: 395, name: 'IC' },
    ].forEach((t) => {
      g.append('text')
        .attr('x', 48)
        .attr('y', t.y)
        .attr('font-size', 9)
        .attr('font-weight', '500')
        .attr('fill', 'var(--color-text-tertiary)')
        .text(t.name);
    });

    const hotGrad = defs.append('radialGradient').attr('id', `${this.svgId}-hot-grad`);
    hotGrad.append('stop').attr('offset', '0%').attr('stop-color', '#EF9F27').attr('stop-opacity', 0.18);
    hotGrad.append('stop').attr('offset', '100%').attr('stop-color', '#EF9F27').attr('stop-opacity', 0);

    g.append('ellipse')
      .attr('cx', 430).attr('cy', 250)
      .attr('rx', 90).attr('ry', 150)
      .attr('fill', `url(#${this.svgId}-hot-grad)`);

    g.append('text')
      .attr('x', 430).attr('y', 120)
      .attr('font-size', 10)
      .attr('fill', 'var(--color-text-warning)')
      .attr('font-weight', '600')
      .attr('text-anchor', 'middle')
      .text('● hot zone');

    const coldGrad = defs.append('radialGradient').attr('id', `${this.svgId}-cold-grad`);
    coldGrad.append('stop').attr('offset', '0%').attr('stop-color', '#3B8BD4').attr('stop-opacity', 0.16);
    coldGrad.append('stop').attr('offset', '100%').attr('stop-color', '#3B8BD4').attr('stop-opacity', 0);

    g.append('ellipse')
      .attr('cx', 140).attr('cy', 240)
      .attr('rx', 85).attr('ry', 130)
      .attr('fill', `url(#${this.svgId}-cold-grad)`);

    g.append('text')
      .attr('x', 140).attr('y', 125)
      .attr('font-size', 10)
      .attr('fill', 'var(--color-text-info)')
      .attr('font-weight', '600')
      .attr('text-anchor', 'middle')
      .text('● cold void');
  }

  drawScenarioOverlays(g) {
    if (this.scenarioDealId === 'deal-dreamteam') {
      g.append('circle')
        .attr('cx', 390).attr('cy', 65)
        .attr('r', 35)
        .attr('fill', 'none')
        .attr('stroke', 'var(--color-border-danger)')
        .attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '4 4');

      g.append('text')
        .attr('x', 390).attr('y', 112)
        .attr('font-size', 9.5)
        .attr('font-weight', 'bold')
        .attr('fill', 'var(--color-text-danger)')
        .attr('text-anchor', 'middle')
        .text('CTO Blocker Risk');
    }
  }

  drawLinks(g) {
    const linkGroup = g.append('g').attr('class', 'links');

    this.links.forEach((rel) => {
      const sourceNode = this.nodes.find((s) => s.id === rel.source);
      const targetNode = this.nodes.find((s) => s.id === rel.target);
      if (!sourceNode || !targetNode) return;

      let strokeColor = 'var(--color-border-primary)';
      let opacity = 0.45;
      const strokeWidth = rel.strength || 2;

      if (rel.color) {
        strokeColor = rel.color;
        opacity = 0.6;
      }

      const dx = targetNode.x - sourceNode.x;
      const dy = targetNode.y - sourceNode.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      let x1 = sourceNode.x;
      let y1 = sourceNode.y;
      let x2 = targetNode.x;
      let y2 = targetNode.y;

      if (dist > 0) {
        const sRad = nodeRadius(sourceNode) + 2;
        const tRad = nodeRadius(targetNode) + 2;
        x1 = sourceNode.x + (dx * sRad) / dist;
        y1 = sourceNode.y + (dy * sRad) / dist;
        x2 = targetNode.x - (dx * tRad) / dist;
        y2 = targetNode.y - (dy * tRad) / dist;
      }

      linkGroup.append('line')
        .attr('class', 'edge')
        .attr('x1', x1).attr('y1', y1)
        .attr('x2', x2).attr('y2', y2)
        .attr('stroke', strokeColor)
        .attr('stroke-width', strokeWidth)
        .attr('stroke-opacity', opacity)
        .attr('stroke-dasharray', rel.dashed ? '4 4' : 'none');
    });
  }

  drawNodes(g) {
    const nodeGroup = g.append('g').attr('class', 'nodes');

    this.nodes.forEach((node) => {
      const colors = STATUS_COLORS[node.status] || STATUS_COLORS.unengaged;
      const isSelected = node.id === this.selectedNodeId;
      const radius = nodeRadius(node);

      const group = nodeGroup.append('g')
        .attr('class', 'node-group')
        .style('cursor', 'pointer')
        .on('click', (event) => {
          event.stopPropagation();
          this.selectNode(node.id);
        });

      if (isSelected) {
        group.append('circle')
          .attr('cx', node.x).attr('cy', node.y)
          .attr('r', radius + 5)
          .attr('fill', 'none')
          .attr('stroke', '#3b82f6')
          .attr('stroke-width', 2)
          .attr('class', 'fade-in');
      }

      if (node.status === 'ghosting') {
        group.append('circle')
          .attr('cx', node.x).attr('cy', node.y)
          .attr('r', radius + 3)
          .attr('fill', 'none')
          .attr('stroke', 'var(--color-border-danger)')
          .attr('stroke-width', 1.5)
          .attr('class', 'pulse-node');
      }

      group.append('circle')
        .attr('cx', node.x).attr('cy', node.y)
        .attr('r', radius)
        .attr('fill', colors.bg)
        .attr('stroke', colors.stroke)
        .attr('stroke-width', isSelected ? 2.5 : 1.5);

      const foWidth = radius * 1.7;
      const foHeight = radius * 1.7;
      const titleFontSize = radius > 24 ? '9px' : '8px';
      const nameFontSize = radius > 24 ? '8px' : '7px';

      group.append('foreignObject')
        .attr('x', node.x - foWidth / 2)
        .attr('y', node.y - foHeight / 2)
        .attr('width', foWidth)
        .attr('height', foHeight)
        .append('xhtml:div')
        .style('width', `${foWidth}px`)
        .style('height', `${foHeight}px`)
        .style('display', 'flex')
        .style('flex-direction', 'column')
        .style('align-items', 'center')
        .style('justify-content', 'center')
        .style('text-align', 'center')
        .style('line-height', '1.1')
        .style('pointer-events', 'none')
        .html(`
          <div style="font-weight:600;font-size:${titleFontSize};color:${colors.text};overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word">${node.title || ''}</div>
          <div style="font-size:${nameFontSize};color:${colors.sub};margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;opacity:0.9">${node.name}</div>
        `);

      if (node.heatScore > 0) {
        group.append('text')
          .attr('x', node.x)
          .attr('y', node.y + radius - 6)
          .attr('text-anchor', 'middle')
          .attr('font-size', 7.5)
          .attr('font-weight', 'bold')
          .attr('fill', colors.stroke)
          .text(`${node.heatScore.toFixed(1)} ●`);
      }

      if (node.status === 'at-risk' && isEconomicBuyer(node)) {
        group.append('circle')
          .attr('cx', node.x + 22).attr('cy', node.y - 20)
          .attr('r', 6)
          .attr('fill', 'var(--color-border-warning)');
        group.append('text')
          .attr('x', node.x + 22).attr('y', node.y - 17)
          .attr('text-anchor', 'middle')
          .attr('font-size', 8)
          .attr('fill', '#fff')
          .attr('font-weight', 'bold')
          .text('!');
      }
    });
  }

  drawLegend(svg) {
    const legendData = [
      { color: 'var(--color-border-success)', bg: 'var(--color-background-success)', label: 'Champion' },
      { color: 'var(--color-border-warning)', bg: 'var(--color-background-warning)', label: 'At-risk' },
      { color: 'var(--color-border-danger)', bg: 'var(--color-background-danger)', label: 'Ghosting' },
      { color: 'var(--color-border-gray)', bg: 'var(--color-background-gray)', label: 'Unengaged' },
    ];

    const legendWidth = 380;
    const legendSpacing = legendWidth / (legendData.length - 1);

    const legendGroup = svg.append('g').attr('transform', 'translate(40, 20)');

    legendData.forEach((leg, i) => {
      const xOffset = i * legendSpacing;
      legendGroup.append('circle')
        .attr('cx', xOffset).attr('cy', 0)
        .attr('r', 5)
        .attr('fill', leg.bg)
        .attr('stroke', leg.color)
        .attr('stroke-width', 1.5);

      legendGroup.append('text')
        .attr('x', xOffset + 9).attr('y', 3.5)
        .attr('font-size', 9.5)
        .attr('font-weight', '500')
        .attr('fill', 'var(--color-text-secondary)')
        .text(leg.label);
    });

    const lineLegendGroup = svg.append('g').attr('transform', 'translate(40, 38)');

    lineLegendGroup.append('line')
      .attr('x1', 0).attr('y1', 0)
      .attr('x2', 20).attr('y2', 0)
      .attr('stroke', 'var(--color-border-primary)')
      .attr('stroke-width', 2);

    lineLegendGroup.append('text')
      .attr('x', 26).attr('y', 3.5)
      .attr('font-size', 9)
      .attr('fill', 'var(--color-text-tertiary)')
      .text('Reporting / Formal Authority');

    lineLegendGroup.append('line')
      .attr('x1', legendSpacing * 2).attr('y1', 0)
      .attr('x2', legendSpacing * 2 + 20).attr('y2', 0)
      .attr('stroke', 'var(--color-border-primary)')
      .attr('stroke-width', 1.5)
      .attr('stroke-dasharray', '3 3');

    lineLegendGroup.append('text')
      .attr('x', legendSpacing * 2 + 26).attr('y', 3.5)
      .attr('font-size', 9)
      .attr('fill', 'var(--color-text-tertiary)')
      .text('Informal Influence / Cross-dept check');
  }
}
