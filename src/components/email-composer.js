import { store } from '../data/store.js';
import { orchestrator } from '../agents/orchestrator.js';

export class EmailComposerPanel {
  constructor(drawerId) {
    this.drawerId = drawerId;
    this.stakeholderId = null;
    this.init();
  }

  init() {
    this.drawer = document.getElementById(this.drawerId);
    this.closeBtn = document.getElementById('close-email-drawer');
    this.generateBtn = document.getElementById('btn-generate-email');
    this.goalSelect = document.getElementById('email-goal-select');
    this.toneSelect = document.getElementById('email-tone-select');
    this.resultSection = document.getElementById('email-result-section');
    
    this.subjectVal = document.getElementById('email-subject-val');
    this.bodyVal = document.getElementById('email-body-val');
    this.copyBtn = document.getElementById('btn-copy-email');
    this.regenerateBtn = document.getElementById('btn-regenerate-email');
    this.sendBtn = document.getElementById('btn-send-email');

    // Drawer close action
    this.closeBtn.addEventListener('click', () => this.close());
    
    // Generate action
    this.generateBtn.addEventListener('click', () => this.generate());
    this.regenerateBtn.addEventListener('click', () => this.generate());

    // Copy to clipboard
    this.copyBtn.addEventListener('click', () => this.copyToClipboard());

    // Send & Log action
    if (this.sendBtn) {
      this.sendBtn.addEventListener('click', () => this.sendAndLog());
    }
  }

  open(stakeholderId) {
    this.stakeholderId = stakeholderId;
    this.attachedCollateralId = null; // Reset collateral tracking
    const stakeholder = store.getStakeholder(stakeholderId);
    if (!stakeholder) return;

    // Set header details
    document.getElementById('email-recipient-name').textContent = `${stakeholder.name} (${stakeholder.title})`;
    
    const statusBadge = document.getElementById('email-recipient-status');
    statusBadge.textContent = stakeholder.status;
    statusBadge.className = `badge ${
      stakeholder.status === 'champion' ? 'badge-green' : 
      stakeholder.status === 'ghosting' ? 'badge-red' : 'badge-amber'
    }`;

    // Reset result state
    this.resultSection.style.display = 'none';
    this.generateBtn.disabled = false;
    this.generateBtn.innerHTML = `<i class="ti ti-wand"></i> Generate AI Draft`;

    // Slide in drawer
    this.drawer.classList.add('active');
  }

  close() {
    this.drawer.classList.remove('active');
  }

  async generate() {
    const goal = this.goalSelect.value;
    const tone = this.toneSelect.value;
    
    this.generateBtn.disabled = true;
    this.generateBtn.innerHTML = `<i class="ti ti-loader animate-spin" style="animation: spin 1s linear infinite;"></i> Composing...`;
    this.regenerateBtn.disabled = true;

    try {
      const result = await orchestrator.draftEmail(this.stakeholderId, goal, tone);
      
      this.subjectVal.textContent = result.subject;
      this.bodyVal.value = result.body;
      
      this.resultSection.style.display = 'flex';
    } catch (e) {
      console.error(e);
      alert("Failed to compose email using OpenAI. Standard template loaded.");
    } finally {
      this.generateBtn.disabled = false;
      this.generateBtn.innerHTML = `<i class="ti ti-wand"></i> Generate AI Draft`;
      this.regenerateBtn.disabled = false;
    }
  }

  copyToClipboard() {
    const subject = this.subjectVal.textContent;
    const body = this.bodyVal.value;
    
    const textToCopy = `Subject: ${subject}\n\n${body}`;
    
    navigator.clipboard.writeText(textToCopy).then(() => {
      const originalText = this.copyBtn.innerHTML;
      this.copyBtn.innerHTML = `<i class="ti ti-check" style="color:var(--color-text-success)"></i> Copied!`;
      setTimeout(() => {
        this.copyBtn.innerHTML = originalText;
      }, 1500);
    }).catch(err => {
      console.error('Could not copy email text: ', err);
    });
  }

  // Support injecting text directly (e.g. from Collateral matches)
  insertAttachmentReference(fileName, fileSummary, collateralId = null) {
    this.attachedCollateralId = collateralId;
    if (this.resultSection.style.display === 'flex') {
      const currentValue = this.bodyVal.value;
      const injection = `\n\nI've also attached our "${fileName}" for your review. ${fileSummary}\n`;
      
      // Inject before signoff
      const signoffIndex = currentValue.lastIndexOf("Best regards") !== -1 ? 
                           currentValue.lastIndexOf("Best regards") : 
                           currentValue.lastIndexOf("Best,");

      if (signoffIndex !== -1) {
        this.bodyVal.value = currentValue.slice(0, signoffIndex) + injection + currentValue.slice(signoffIndex);
      } else {
        this.bodyVal.value = currentValue + injection;
      }
    }
  }

  sendAndLog() {
    if (!this.stakeholderId) return;
    
    const subject = this.subjectVal.textContent;
    const body = this.bodyVal.value;
    
    store.addComm({
      stakeholderId: this.stakeholderId,
      channel: 'email',
      direction: 'outbound',
      subject: subject,
      rawContent: body,
      summary: `Outbound email logged: "${subject}"`,
      sentiment: 'neutral',
      collateralId: this.attachedCollateralId
    });

    const originalText = this.sendBtn.innerHTML;
    this.sendBtn.disabled = true;
    this.sendBtn.innerHTML = `<i class="ti ti-check"></i> Logged to CRM!`;
    
    setTimeout(() => {
      this.sendBtn.disabled = false;
      this.sendBtn.innerHTML = originalText;
      this.close();
    }, 1200);
  }
}
export default EmailComposerPanel;
