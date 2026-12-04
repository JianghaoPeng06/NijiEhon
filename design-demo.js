import { setButtonPending } from './form-feedback.js';

const demo = document.querySelector('[data-design-demo]');
const form = demo.querySelector('form');
const field = form.querySelector('input');
const button = form.querySelector('button');
const error = form.querySelector('.field-error');
const status = form.querySelector('[role="status"]');
let finishLoading;

function setError(show) {
  error.hidden = !show;
  if (show) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', error.id);
  } else {
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  }
}
function showState(state) {
  finishLoading?.();
  finishLoading = undefined;
  demo.dataset.state = state;
  field.disabled = button.disabled = state === 'disabled';
  field.value = state === 'error' ? 'example' : state === 'loading' ? 'name@example.com' : '';
  setError(state === 'error');
  status.textContent = state === 'disabled' ? '此表单当前不可用。' : '';
  if (state === 'loading') finishLoading = setButtonPending(button, '正在提交…');
}
demo.querySelector('fieldset').addEventListener('change', event => showState(event.target.value));
form.noValidate = true;
form.addEventListener('submit', event => {
  event.preventDefault();
  if (button.disabled || button.hasAttribute('aria-busy')) return;
  setError(!field.validity.valid);
  status.textContent = field.validity.valid ? '示例校验通过。' : '';
  if (!field.validity.valid) field.focus();
});
field.addEventListener('input', () => {
  status.textContent = '';
  if (field.validity.valid) setError(false);
});
