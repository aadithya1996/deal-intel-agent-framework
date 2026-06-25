import { store } from '../data/store.js';
import { RelationshipGraphRenderer } from './relationship-graph-core.js';

export class RelationshipGraph {
  constructor(svgId, onSelectNode) {
    this.renderer = new RelationshipGraphRenderer(svgId, {
      onSelectNode: (node) => onSelectNode?.(node.id),
      resetZoomBtnId: 'btn-reset-zoom',
      scenarioDealId: store.activeDealId,
    });

    store.on('change', () => {
      this.renderer.setData(store.getStakeholders(), store.getRelationships(), {
        scenarioDealId: store.activeDealId,
      });
    });
    store.on('stakeholders:update', () => {
      this.renderer.setData(store.getStakeholders(), store.getRelationships(), {
        scenarioDealId: store.activeDealId,
      });
    });

    this.renderer.setData(store.getStakeholders(), store.getRelationships(), {
      scenarioDealId: store.activeDealId,
    });
  }

  setView() {
    // thermal/scenario views removed — graph-only renderer
  }

  selectNode(nodeId) {
    this.renderer.selectNode(nodeId);
  }
}

export default RelationshipGraph;
