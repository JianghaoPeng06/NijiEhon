export function showFieldError(field, message) {
  const id = field.id + '-error';
  let note = field.ownerDocument.getElementById(id);
  const descriptions = (field.getAttribute('aria-describedby') || '').split(/\s+/).filter(value => value && value !== id);
  if (message) {
    if (!note) {
      note = field.ownerDocument.createElement('small');
      note.id = id;
      note.className = 'field-error';
      (field.closest('.password-field, .shop-quantity') || field).after(note);
    }
    note.textContent = message;
    field.setAttribute('aria-invalid', 'true');
    descriptions.push(id);
  } else {
    note?.remove();
    field.removeAttribute('aria-invalid');
  }
  if (descriptions.length) field.setAttribute('aria-describedby', descriptions.join(' '));
  else field.removeAttribute('aria-describedby');
}

export function validateFields(form, messages) {
  if (!form) return;
  let edited = new WeakSet();
  form.noValidate = true;
  const messageFor = field => typeof messages[field.id] === 'function' ? messages[field.id](field) : messages[field.id];
  form.addEventListener('input', ({ target }) => {
    if (!messages[target.id]) return;
    edited.add(target);
    if (target.hasAttribute('aria-invalid')) showFieldError(target, target.validity.valid ? '' : messageFor(target));
  });
  form.addEventListener('focusout', ({ target }) => {
    if (edited.has(target) && target.willValidate && !target.validity.valid) showFieldError(target, messageFor(target));
  });
  form.addEventListener('submit', event => {
    const invalid = [...form.elements].filter(field => field.willValidate && !field.validity.valid);
    if (!invalid.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    for (const field of invalid) showFieldError(field, messageFor(field) || field.validationMessage);
    invalid[0].focus();
  }, { capture: true });
  form.addEventListener('reset', () => {
    edited = new WeakSet();
    form.querySelectorAll('[aria-invalid="true"]').forEach(field => {
      showFieldError(field, '');
    });
  });
}

export function setButtonPending(button, label) {
  const original = button.textContent;
  button.style.minInlineSize = `${button.getBoundingClientRect().width}px`;
  button.setAttribute('aria-busy', 'true');
  button.setAttribute('aria-disabled', 'true');
  button.textContent = label;
  return () => {
    button.textContent = original;
    button.style.removeProperty('min-inline-size');
    button.removeAttribute('aria-busy');
    button.removeAttribute('aria-disabled');
  };
}
