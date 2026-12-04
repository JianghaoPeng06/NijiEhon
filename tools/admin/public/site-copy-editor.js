const blockSelector = 'h1, h2, h3, h4, h5, h6, p, li, th, td, caption, figcaption, summary, button, label, legend, dt, dd';

export function mountCopyEditor(frame, chapters, dialog, onChange, onSave) {
  const page = frame.contentDocument;
  const root = page.querySelector('main');
  const fields = new Map(chapters.flatMap(chapter => chapter.fields).map(field => [field.id, field]));
  const targets = new Map();
  const groups = new Map();
  const updates = {};
  let editing = false;
  let active;

  function bind(id, block, apply) {
    const field = fields.get(id);
    if (!field) return;
    targets.set(id, block);
    if (!groups.has(block)) groups.set(block, { tabindex: block.getAttribute('tabindex'), entries: [] });
    groups.get(block).entries.push({ field, apply });
  }

  const walker = page.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  for (let marker; (marker = walker.nextNode());) {
    const id = /^admin-copy:(\d+)$/.exec(marker.data)?.[1];
    const node = marker.nextSibling;
    if (id === undefined || node?.nodeType !== Node.TEXT_NODE) continue;
    const parent = node.parentElement;
    const leading = node.data.match(/^\s*/)[0];
    const trailing = node.data.match(/\s*$/)[0];
    bind(Number(id), parent.closest(blockSelector) || parent, text => { node.data = leading + text + trailing; });
  }
  for (const node of root.querySelectorAll('[data-admin-copy-attribute]')) {
    const id = Number(node.dataset.adminCopyAttribute);
    if (node.tagName === 'TIME') {
      bind(id, node.closest(blockSelector) || node, text => {
        const [year, month, day] = text.split('-').map(Number);
        node.dateTime = text;
        node.textContent = `${year} 年 ${month} 月 ${day} 日`;
      });
    } else bind(id, node, text => { node.alt = text; });
  }

  const style = page.createElement('style');
  style.textContent = `
    [data-copy-editable] { cursor: text; }
    [data-copy-editable]:is(:hover, :focus-visible) { outline: 2px solid #1466c3; outline-offset: 3px; }
  `;
  page.head.append(style);

  const fieldsPanel = dialog.querySelector('[data-copy-inputs]');
  const context = dialog.querySelector('[data-copy-context]');
  const dialogForm = dialog.querySelector('form');
  function open(block) {
    active = block;
    const { entries } = groups.get(block);
    context.hidden = entries.length === 1;
    context.textContent = block.textContent.trim();
    const controls = entries.map(({ field }) => {
      const label = document.createElement('label');
      label.textContent = field.label;
      const control = document.createElement(field.type === 'date' ? 'input' : 'textarea');
      if (field.type === 'date') control.type = 'date';
      else control.rows = Math.min(8, Math.max(2, Math.ceil(field.value.length / 38)));
      control.name = `copy-${field.id}`;
      control.required = field.required;
      control.maxLength = 12000;
      control.value = updates[field.id] ?? field.value;
      control.oninput = () => control.setCustomValidity(field.required && !control.value.trim() ? '请填写文案。' : '');
      label.append(control);
      return label;
    });
    fieldsPanel.replaceChildren(...controls);
    dialog.showModal();
  }
  dialogForm.onsubmit = event => {
    event.preventDefault();
    if (event.submitter?.value === 'apply') {
      for (const { field, apply } of groups.get(active).entries) {
        const text = dialogForm.elements[`copy-${field.id}`].value.trim();
        if (text === field.value) delete updates[field.id];
        else updates[field.id] = text;
        apply(text);
      }
      onChange(Object.keys(updates).length > 0);
    }
    dialog.close();
  };
  dialog.onclose = () => active?.focus({ preventScroll: true });

  root.addEventListener('click', event => {
    const block = event.target.closest('[data-copy-editable]');
    if (!editing || !groups.has(block)) return;
    event.preventDefault();
    event.stopPropagation();
    open(block);
  }, true);
  root.addEventListener('keydown', event => {
    if (!editing || !['Enter', ' '].includes(event.key) || !groups.has(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    open(event.target);
  }, true);
  page.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    onSave();
  });
  page.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    const destination = new URL(link.href);
    if (destination.origin === page.location.origin && destination.pathname === page.location.pathname) return;
    link.target = '_blank';
    link.relList.add('noopener');
  });

  return {
    updates,
    showChapter(index) {
      const chapter = chapters[index];
      const target = page.getElementById(chapter.anchor) || targets.get(chapter.fields[0]?.id);
      target?.scrollIntoView({ block: 'start' });
    },
    setEditing(active) {
      editing = active;
      for (const [block, { tabindex }] of groups) {
        block.toggleAttribute('data-copy-editable', active);
        if (active) block.tabIndex = 0;
        else if (tabindex == null) block.removeAttribute('tabindex');
        else block.setAttribute('tabindex', tabindex);
      }
    }
  };
}
