import { channelLabels, combinationLimit } from './purchase-options.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(text, click) {
  const node = element('button', text, 'secondary');
  node.type = 'button';
  node.onclick = click;
  return node;
}

function field(title, control) {
  const label = element('label', title);
  label.append(control);
  return label;
}

function textInput(value, placeholder, limit, update) {
  const input = element('input');
  input.value = value;
  input.maxLength = limit;
  input.placeholder = placeholder;
  input.oninput = () => update(input.value);
  return input;
}

// Yield paths lazily so adding a single SKU never expands the entire matrix.
function* combinations(dimensions, allowSkip = false, prefix = []) {
  const group = dimensions[prefix.length];
  if (!group) {
    yield prefix;
    return;
  }
  for (let i = 0; i < group.values.length; i++) {
    yield* combinations(dimensions, allowSkip, [...prefix, i]);
  }
  if (allowSkip && prefix.length) yield* combinations(dimensions, true, [...prefix, -1]);
}

export function editVariants(container, record, priced, changed, flash) {
  const dimensions = structuredClone(record?.dimensions || []);
  const variants = structuredClone(record?.variants || []);
  function newRow(selections) {
    return { id: crypto.randomUUID(), selections, channels: ['digital'], price: '', stock: 'available', note: '', deliveryNote: '' };
  }
  if (!variants.length) variants.push(newRow([]));
  const dimensionList = element('div', '', 'spec-list');
  const rowList = element('div', '', 'spec-list');
  const addDimension = action('＋ 规格', () => {
    dimensions.push({ name: '', values: [''] });
    for (const row of variants) row.selections.push(0);
    refresh();
    dimensionList.lastElementChild.querySelector('input').focus();
  });
  const addRow = action('＋ 可售组合', () => {
    if (variants.length >= combinationLimit) return;
    const used = new Set(variants.map(row => row.selections.join(',')));
    function firstUnused(allowSkip) {
      for (const path of combinations(dimensions, allowSkip)) {
        if (!used.has(path.join(','))) return path;
      }
    }
    const next = firstUnused(false) || firstUnused(true);
    if (!next) return flash('已有全部组合。可以先添加新的规格或分类选项。');
    const row = newRow(next);
    variants.push(row);
    drawRows(row.id);
    changed();
    rowList.lastElementChild.querySelector('summary').focus();
  });
  const fillRows = action('补齐全部组合', () => {
    const count = dimensions.reduce((total, group) => total * group.values.length, 1);
    if (count > combinationLimit) {
      flash('全部展开会超过 ' + combinationLimit + ' 个组合，请逐条添加实际出售的组合。', true);
      return;
    }
    const existing = new Set(variants.map(row => row.selections.join(',')));
    const missing = [...combinations(dimensions)].filter(path => !existing.has(path.join(',')));
    if (!missing.length) return flash('所有完整组合都已添加。');
    if (variants.length + missing.length > combinationLimit) return flash('请逐条添加需要的组合。', true);
    if (!window.confirm('添加 ' + missing.length + ' 个组合？请核对每行的价格、库存和交付渠道。')) return;
    variants.push(...missing.map(newRow));
    drawRows(missing.length === 1 ? variants.at(-1).id : undefined);
    changed();
  });
  const controls = element('div', '', 'combination-controls');
  controls.append(addRow, fillRows);
  const heading = element('h3', '可售组合');
  const tip = element('p', '只添加实际出售的组合。某条分支无需选择的规格可设为「不适用」。', 'hint');
  container.append(dimensionList, addDimension, heading, tip, rowList, controls);

  function refresh(openId) {
    drawDimensions();
    drawRows(openId);
    changed();
  }
  function drawDimensions() {
    dimensionList.replaceChildren(...dimensions.map((group, d) => {
      const box = element('fieldset', '', 'dimension-editor');
      box.append(element('legend', '规格 ' + (d + 1)));
      const name = textInput(group.name, '例如 卡片类型', 80, value => { group.name = value; drawRows(); });
      name.required = true;
      const remove = action('移除规格', () => {
        if (!window.confirm('移除此规格？已有组合会保留，请检查是否出现重复组合。')) return;
        dimensions.splice(d, 1);
        variants.forEach(row => row.selections.splice(d, 1));
        refresh();
      });
      const header = element('div', '', 'spec-input-row');
      header.append(field('规格名称', name), remove);
      box.append(header);
      group.values.forEach((value, i) => {
        const line = element('div', '', 'spec-input-row');
        const input = textInput(value, '例如 实体卡', 80, text => { group.values[i] = text; drawRows(); });
        input.required = true;
        const removeValue = action('移除', () => {
          if (variants.some(row => row.selections[d] === i)) {
            flash('此选项仍被组合使用。请先更改或移除对应组合。', true);
            return;
          }
          group.values.splice(i, 1);
          variants.forEach(row => { if (row.selections[d] > i) row.selections[d]--; });
          refresh();
        });
        removeValue.disabled = group.values.length === 1;
        line.append(field('选项 ' + (i + 1), input), removeValue);
        box.append(line);
      });
      const addValue = action('＋ 分类选项', () => {
        group.values.push('');
        refresh();
        dimensionList.children[d].querySelector('.spec-input-row:last-of-type input').focus();
      });
      addValue.disabled = group.values.length >= 100;
      box.append(addValue);
      return box;
    }));
    addDimension.disabled = dimensions.length >= 12;
  }

  function drawRows(openId) {
    const opened = new Set([...rowList.querySelectorAll('details[open]')].map(node => node.dataset.id));
    rowList.replaceChildren(...variants.map((row, i) => {
      const box = element('details', '', 'combination');
      box.dataset.id = row.id;
      box.open = opened.has(row.id) || row.id === openId || variants.length === 1;
      const summary = element('summary');
      function summarize() {
        const name = row.selections.map((index, d) => dimensions[d].values[index]).filter(Boolean).join(' / ') || '默认组合';
        const price = priced() && row.price ? 'USD ' + row.price : '价格待公布';
        const channels = row.channels.map(value => channelLabels[value]).join('、') || '待选渠道';
        const state = { restock: '待补货', planned: '筹备中' }[row.stock];
        summary.textContent = [name, price, channels, state].filter(Boolean).join(' · ');
      }
      summarize();
      const body = element('div', '', 'combination-fields');
      dimensions.forEach((group, d) => {
        const select = element('select');
        if (d > 0 || row.selections[d] === -1) select.add(new Option('不适用（跳过此规格）', '-1'));
        group.values.forEach((name, i) => select.add(new Option(name || '选项 ' + (i + 1), String(i))));
        select.value = String(row.selections[d]);
        select.onchange = () => { row.selections[d] = Number(select.value); summarize(); changed(); };
        body.append(field(group.name || '规格 ' + (d + 1), select));
      });
      const price = textInput(row.price, '0.00', 13, value => { row.price = value; summarize(); });
      price.inputMode = 'decimal';
      price.required = priced() && row.stock !== 'planned';
      price.disabled = !priced();
      const stock = element('select');
      stock.add(new Option('可售', 'available'));
      stock.add(new Option('待补货', 'restock'));
      stock.add(new Option('筹备中', 'planned'));
      stock.value = row.stock;
      stock.onchange = () => {
        row.stock = stock.value;
        price.required = priced() && row.stock !== 'planned';
        summarize();
        changed();
      };
      body.append(field('组合单价（USD）', price), field('库存状态', stock));
      const channels = element('fieldset', '', 'channel-choices');
      channels.append(element('legend', '可用交付渠道'));
      for (const [value, title] of Object.entries(channelLabels)) {
        const input = element('input');
        input.type = 'checkbox';
        input.checked = row.channels.includes(value);
        input.onchange = () => {
          row.channels = input.checked ? [...row.channels, value] : row.channels.filter(id => id !== value);
          summarize();
          changed();
        };
        const label = element('label', '', 'check');
        label.append(input, title);
        channels.append(label);
      }
      const remove = action('移除组合', () => {
        if (!window.confirm('移除这个可售组合及其价格和渠道？')) return;
        variants.splice(i, 1);
        drawRows();
        changed();
      });
      remove.disabled = variants.length === 1;
      body.append(channels, field('组合备注', textInput(row.note, '选填', 160, value => { row.note = value; })),
        field('此组合的交付说明', textInput(row.deliveryNote, '选填', 160, value => { row.deliveryNote = value; })), remove);
      box.append(summary, body);
      return box;
    }));
    addRow.disabled = fillRows.disabled = !dimensions.length || variants.length >= combinationLimit;
  }
  drawDimensions();
  drawRows();
  return { dimensions, variants, drawRows };
}
