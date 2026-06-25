import { api } from './api.js';

const TIMELINE_HOP_COUNT = 4;

/**
 * Button-driven timeline stepper. Replaces the old drag slider with an explicit
 * "Next hop" button so the demo advances one ingest batch (one agent run) at a time.
 * Public API kept stable for main.js: init, reinit, reset, getCurrentTs, simNow.
 */
class TimelineSlider {
  constructor(nextBtnEl, markersEl, dateEl, rangeEl, progressEl, onAdvance, onReset) {
    this.nextBtn = nextBtnEl;
    this.nextLabel = document.getElementById('mc-timeline-next-label');
    this.markersEl = markersEl;
    this.dateEl = dateEl;
    this.rangeEl = rangeEl;
    this.progressEl = progressEl;
    this.onAdvance = onAdvance;
    this.onReset = onReset;

    this.timeline = null;
    this.ingestTimestamps = [];
    this.hopPlan = [];
    /** Last hop index that successfully ingested (0 = Day 0, max = total hops). */
    this.committedIndex = 0;
    this.simNow = null;
    this.busy = false;

    this.nextBtn?.addEventListener('click', () => this.advanceNext());
  }

  async init() {
    await this.syncState();
    this.timeline = await api.getTimeline();

    this.hopPlan = Array.isArray(this.timeline?.hop_plan) ? this.timeline.hop_plan : [];

    const fromPlan = this.hopPlan.length === TIMELINE_HOP_COUNT
      ? this.hopPlan.map((h) => h.ingest_through_ts)
      : [];

    const rawIngest = Array.isArray(this.timeline?.ingest_timestamps)
      ? this.timeline.ingest_timestamps
      : [];

    const ingest = fromPlan.length === TIMELINE_HOP_COUNT
      ? fromPlan
      : rawIngest.slice(0, TIMELINE_HOP_COUNT);

    if (!ingest.length && !this.timeline?.min_ts) {
      this.setNextDisabled(true);
      this.dateEl.textContent = 'No events — start demo';
      this.rangeEl.textContent = '';
      this.renderMarkers();
      this.renderProgress();
      return;
    }

    if (rawIngest.length > TIMELINE_HOP_COUNT && fromPlan.length !== TIMELINE_HOP_COUNT) {
      console.warn(
        `[Timeline] Expected ${TIMELINE_HOP_COUNT} hops but API returned ${rawIngest.length} — restart API server and start a new demo run`,
      );
    }

    this.ingestTimestamps = ingest.length
      ? ingest
      : this.buildTimestampScale(this.timeline.min_ts, this.timeline.max_ts, TIMELINE_HOP_COUNT);

    this.hopPlan = this.hopPlan.length === TIMELINE_HOP_COUNT
      ? this.hopPlan
      : this.ingestTimestamps.map((ts, idx) => ({
          hop: idx + 1,
          ingest_through_ts: ts,
          label: `Hop ${idx + 1}`,
          summary: null,
          alert_kind: null,
        }));

    this.committedIndex = this.simNow ? this.indexForSimNow(this.simNow) : 0;

    this.renderMarkers();
    this.renderProgress();
    this.updateDisplay();
    this.updateNextButton();

    const minDate = new Date(this.timeline.min_ts || this.ingestTimestamps[0]).toLocaleDateString();
    const maxDate = new Date(this.timeline.max_ts || this.ingestTimestamps[this.ingestTimestamps.length - 1]).toLocaleDateString();
    const hopCount = this.ingestTimestamps.length;
    this.rangeEl.textContent = `${minDate} — ${maxDate} · ${hopCount} hop${hopCount === 1 ? '' : 's'}`;
  }

  indexForSimNow(simNow) {
    if (!simNow || !this.ingestTimestamps.length) return 0;
    let idx = 0;
    for (let i = 0; i < this.ingestTimestamps.length; i += 1) {
      if (new Date(this.ingestTimestamps[i]).getTime() <= new Date(simNow).getTime()) {
        idx = i + 1;
      }
    }
    return idx;
  }

  async syncState() {
    try {
      const state = await api.getDemoState();
      this.simNow = state.sim_now || null;
    } catch {
      this.simNow = null;
    }
  }

  async reinit() {
    this.committedIndex = 0;
    await this.syncState();
    await this.init();
  }

  buildTimestampScale(minTs, maxTs, steps = TIMELINE_HOP_COUNT) {
    const min = new Date(minTs).getTime();
    const max = new Date(maxTs).getTime();
    const stepMs = (max - min) / steps;

    const timestamps = [];
    for (let i = 1; i <= steps; i += 1) {
      timestamps.push(new Date(min + i * stepMs).toISOString());
    }
    return timestamps;
  }

  renderMarkers() {
    this.markersEl.innerHTML = '';
    const total = this.ingestTimestamps.length;
    if (!total) return;

    const markers = this.hopPlan.length === total
      ? this.hopPlan
      : this.ingestTimestamps.map((ts, idx) => ({
          hop: idx + 1,
          ingest_through_ts: ts,
          label: `Hop ${idx + 1}`,
          alert_kind: null,
        }));

    markers.forEach((hop, idx) => {
      const pct = ((idx + 1) / total) * 100;
      const dot = document.createElement('div');
      const reached = idx + 1 <= this.committedIndex;
      dot.className = `mc-timeline-marker ${hop.alert_kind ? 'alert' : ''} ${reached ? 'reached' : ''}`;
      dot.style.left = `${pct}%`;
      const dateStr = hop.ingest_through_ts
        ? new Date(hop.ingest_through_ts).toLocaleDateString()
        : '';
      dot.title = `Hop ${hop.hop}: ${hop.label}${dateStr ? `\n${dateStr}` : ''}${hop.summary ? `\n${hop.summary}` : ''}`;
      this.markersEl.appendChild(dot);
    });
  }

  renderProgress() {
    if (!this.progressEl) return;
    const total = this.ingestTimestamps.length || 1;
    const pct = Math.min(100, (this.committedIndex / total) * 100);
    this.progressEl.style.width = `${pct}%`;
  }

  setNextDisabled(disabled) {
    if (this.nextBtn) this.nextBtn.disabled = disabled;
  }

  updateNextButton() {
    const total = this.ingestTimestamps.length;
    if (!total) {
      this.setNextDisabled(true);
      if (this.nextLabel) this.nextLabel.textContent = 'Next hop';
      return;
    }

    if (this.committedIndex >= total) {
      this.setNextDisabled(true);
      if (this.nextLabel) this.nextLabel.textContent = 'Demo complete';
      return;
    }

    this.setNextDisabled(this.busy);
    const nextHop = this.committedIndex + 1;
    const meta = this.hopPlan[nextHop - 1];
    const label = this.committedIndex === 0
      ? `Start · Hop 1 of ${total}`
      : `Next · Hop ${nextHop} of ${total}`;
    if (this.nextLabel) this.nextLabel.textContent = meta?.label ? `${label}` : label;
  }

  async advanceNext() {
    const total = this.ingestTimestamps.length;
    if (this.busy || !total || this.committedIndex >= total) return;

    const nextIndex = this.committedIndex + 1;
    const toTs = this.ingestTimestamps[nextIndex - 1];
    if (!toTs) return;

    this.setBusy(true);
    try {
      if (this.onAdvance) {
        const result = await this.onAdvance(toTs);
        this.simNow = result?.sim_now || toTs;
        this.committedIndex = Math.max(this.indexForSimNow(this.simNow), nextIndex);
      } else {
        this.simNow = toTs;
        this.committedIndex = nextIndex;
      }
    } catch (err) {
      console.error('Timeline advance failed:', err);
      throw err;
    } finally {
      this.setBusy(false);
      this.renderMarkers();
      this.renderProgress();
      this.updateDisplay();
      this.updateNextButton();
    }
  }

  setBusy(busy) {
    this.busy = busy;
    if (this.nextBtn) {
      this.nextBtn.disabled = busy
        || !this.ingestTimestamps.length
        || this.committedIndex >= this.ingestTimestamps.length;
      this.nextBtn.classList.toggle('is-loading', busy);
    }
    if (busy && this.nextLabel) this.nextLabel.textContent = 'Ingesting…';
  }

  updateDisplay() {
    const total = this.ingestTimestamps.length;
    if (!total) {
      this.dateEl.textContent = 'No timeline';
      return;
    }

    if (this.committedIndex === 0) {
      this.dateEl.textContent = 'Day 0 — empty live state';
      return;
    }

    const ts = this.ingestTimestamps[this.committedIndex - 1];
    const date = new Date(ts);
    const hopMeta = this.hopPlan[this.committedIndex - 1];
    const hopLabel = hopMeta?.label ? `${hopMeta.label} · ` : '';
    this.dateEl.textContent = `${hopLabel}Hop ${this.committedIndex}/${total} · ${date.toLocaleDateString()}`;
  }

  async reset() {
    this.committedIndex = 0;
    this.simNow = null;
    this.renderProgress();
    this.updateDisplay();
    this.updateNextButton();
    if (this.onReset) {
      await this.onReset();
    }
    await this.reinit();
  }

  getCurrentTs() {
    return this.simNow;
  }
}

export { TimelineSlider };
