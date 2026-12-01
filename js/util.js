export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const fmtDate = (s) =>
  new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtDateTime = (s) =>
  new Date(s).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// In-app confirmation. window.confirm() does nothing in some WebViews, so use this instead.
export function confirmDialog(message, { okLabel = 'Yes', cancelLabel = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'confirm';
    dialog.innerHTML = `
      <p>${esc(message)}</p>
      <div class="row">
        <button type="button" class="btn" data-answer="no">${esc(cancelLabel)}</button>
        <button type="button" class="btn ${danger ? 'danger' : 'btn-primary'}" data-answer="yes">${esc(okLabel)}</button>
      </div>`;
    const finish = (answer) => {
      resolve(answer);
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    dialog.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-answer]');
      if (btn) finish(btn.dataset.answer === 'yes');
    });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(false); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
