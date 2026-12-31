import { html, classMap } from "/vendor/lit-html.js";
import { component } from "/vendor/haunted.js";

/**
 * @typedef {Object} BatchJob
 * @property {string} id
 * @property {string} name
 * @property {'PENDING'|'PROCESSING'|'COMPLETED'|'CANCELLED'|'ERROR'} status
 * @property {number} progress
 * @property {string} [secondaryStatus] - Optional second line of status (e.g. "Page 1/5")
 * @property {string} [error]
 */

function BatchProcessor({ 
  jobs = [], 
  isProcessing = false,
  title = "File List"
}) {
  const totalJobs = jobs.length;
  const completedJobs = jobs.filter(j => ['COMPLETED', 'CANCELLED', 'ERROR'].includes(j.status)).length;
  const overallProgress = totalJobs > 0 ? Math.round((completedJobs / totalJobs) * 100) : 0;
  
  const allDone = totalJobs > 0 && completedJobs === totalJobs;
  const hasPending = jobs.some(j => j.status === 'PENDING');
  const hasCompleted = jobs.some(j => j.status === 'COMPLETED');

  const onStart = () => {
    this.dispatchEvent(new CustomEvent('start-requested'));
  };

  const onDownloadZip = () => {
    this.dispatchEvent(new CustomEvent('zip-requested'));
  };

  const onCancelJob = (id) => {
    this.dispatchEvent(new CustomEvent('cancel-job', { detail: id }));
  };

  const onDownloadJob = (id) => {
    this.dispatchEvent(new CustomEvent('download-job', { detail: id }));
  };

  if (jobs.length === 0) return html``;

  return html`

    <div class="batch-processor mt-8">
      <div class="batch-header">
        <h2 class="batch-title">${title}</h2>
        <div class="flex gap-2">
           ${!isProcessing && hasPending ? html`
             <button @click="${onStart}" class="btn btn-primary">
               Start Processing
             </button>
           ` : ""}
           ${allDone && hasCompleted ? html`
             <button @click="${onDownloadZip}" class="btn btn-secondary">
               Download All (ZIP)
             </button>
           ` : ""}
        </div>
      </div>

      <div class="batch-container">
        <div class="global-status-bar">
          <div class="global-status-info">
            <span>Overall Progress</span>
            <span>${completedJobs} / ${totalJobs} (${overallProgress}%)</span>
          </div>
          <div class="global-progress-line" style="width: ${overallProgress}%"></div>
        </div>

        <div class="divide-y divide-slate-100">
          ${jobs.map(job => html`
            <div class="job-row ${classMap({ processing: job.status === 'PROCESSING' })}">
              <div class="batch-status-icon">
                ${job.status === 'COMPLETED' ? html`
                  <svg class="batch-status-success" viewBox="0 0 20 20" fill="currentColor">
                    <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd" />
                  </svg>
                ` : (job.status === 'PROCESSING' ? html`
                  <svg class="batch-spinner" viewBox="0 0 50 50">
                    <circle cx="25" cy="25" r="20" fill="none" stroke-width="5"></circle>
                  </svg>
                ` : (job.status === 'PENDING' ? html`
                  <svg class="batch-status-muted" viewBox="0 0 20 20" fill="currentColor">
                    <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clip-rule="evenodd" />
                  </svg>
                ` : html`
                  <svg class="batch-status-muted" viewBox="0 0 20 20" fill="currentColor">
                    <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd" />
                  </svg>
                `))}
              </div>

              <div class="job-info">
                <span class="job-name truncate" title="${job.name}">${job.name}</span>
                <div class="job-secondary">
                  <span class="job-badge ${classMap({ 
                    processing: job.status === 'PROCESSING',
                    completed: job.status === 'COMPLETED'
                  })}">
                    ${job.status}
                  </span>
                  ${job.secondaryStatus ? html`
                    <span class="truncate">• ${job.secondaryStatus}</span>
                  ` : (job.status === 'PROCESSING' ? html`
                    <span>• ${job.progress}%</span>
                  ` : "")}
                </div>
                ${job.error ? html`<div class="batch-job-error text-xs mt-0.5 truncate">${job.error}</div>` : ""}
              </div>
              
              <div class="flex items-center gap-1">
                ${job.status === 'COMPLETED' ? html`
                  <button @click="${() => onDownloadJob(job.id)}" class="batch-icon-button suggested" title="Download">
                    <svg viewBox="0 0 20 20" fill="currentColor">
                      <path fill-rule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clip-rule="evenodd" />
                    </svg>
                  </button>
                ` : (job.status === 'PENDING' || job.status === 'PROCESSING' ? html`
                  <button @click="${() => onCancelJob(job.id)}" 
                          class="batch-icon-button destructive" title="Cancel">
                    <svg viewBox="0 0 20 20" fill="currentColor">
                      <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
                    </svg>
                  </button>
                ` : "")}
              </div>

              ${job.status === 'PROCESSING' ? html`
                <div class="item-progress-bar" style="width: ${job.progress}%"></div>
              ` : ""}
            </div>
          `)}
        </div>
      </div>
    </div>
  `;
}

customElements.define("batch-processor", component(BatchProcessor, { useShadowDOM: false }));
