export const channelLabels = { digital: '线上交付', physical: '货物运输' };
export const combinationLimit = 200;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function label(value, max, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  check((!required || text) && text.length <= max, '请填写有效的规格名称、选项或备注。');
  return text;
}

function unique(values, message) {
  check(new Set(values).size === values.length, message);
}

// Import the old connection groups once while keeping their cart names for lookup.
function legacyOptions(item) {
  const options = item.variants?.length ? item.variants : [{ name: '默认规格' }];
  const methodNames = { physical: '实体 SIM 卡', esim: 'eSIM', digital: '电子服务' };
  const methods = [...new Set(options.map(option => option.fulfillment || 'digital'))];
  const grouped = methods.length > 1;
  const names = options.map(option => {
    if (grouped && /^(包激活|未激活)(实体卡| eSIM)$/.test(option.name)) return option.name.slice(0, 3);
    return option.name;
  });
  const choices = [...new Set(names)];
  const dimensions = [];
  if (grouped) dimensions.push({ name: '商品类型', values: methods.map(method => methodNames[method]) });
  if (item.variants?.length) dimensions.push({ name: '规格', values: choices });
  const variants = options.map((option, i) => {
    const method = option.fulfillment || 'digital';
    const channel = method === 'physical' ? 'physical' : 'digital';
    const selections = grouped ? [methods.indexOf(method)] : [];
    if (item.variants?.length) selections.push(choices.indexOf(names[i]));
    return {
      id: 'legacy-' + encodeURIComponent(option.name), legacyName: option.name, legacyChannel: channel,
      selections, channels: [channel], price: option.price || item.price || '',
      stock: option.stock || 'available', note: option.note || '', deliveryNote: item.methodNotes?.[method] || ''
    };
  });
  return { dimensions, variants };
}

export function normalizeOptions(item, priced) {
  const source = item.dimensions === undefined ? legacyOptions(item) : item;
  check(Array.isArray(source.dimensions) && source.dimensions.length <= 12, '每个商品最多可设置 12 个规格。');
  const dimensions = source.dimensions.map(group => {
    check(Array.isArray(group.values) && group.values.length && group.values.length <= 100, '每个规格需要 1 至 100 个选项。');
    const values = group.values.map(value => label(value, 80));
    unique(values, '同一规格的选项名称不能重复。');
    return { name: label(group.name, 80), values };
  });
  unique(dimensions.map(group => group.name), '规格名称不能重复。');
  check(Array.isArray(source.variants) && source.variants.length && source.variants.length <= combinationLimit,
    `请设置 1 至 ${combinationLimit} 个可售组合。`);
  const variants = source.variants.map((row, i) => {
    const where = `第 ${i + 1} 个组合`;
    check(typeof row.id === 'string' && /^(?:[a-z\d-]{1,64}|legacy-[^\s]{1,1000})$/i.test(row.id), where + '的标识无效。');
    check(Array.isArray(row.selections) && row.selections.length === dimensions.length && row.selections.every((index, d) =>
      Number.isInteger(index) && index >= -1 && index < dimensions[d].values.length), where + '的选项无效。');
    check(Array.isArray(row.channels) && row.channels.length && row.channels.every(channel => Object.hasOwn(channelLabels, channel)), where + '至少需要一种交付渠道。');
    const price = String(row.price ?? '').trim();
    check(((!priced || row.stock === 'planned') && !price) || /^\d{1,10}(?:\.\d{1,2})?$/.test(price), where + '需要有效的美元单价（最多两位小数）。');
    check(['available', 'restock', 'planned'].includes(row.stock), where + '的状态无效。');
    return { id: row.id, selections: [...row.selections], channels: [...new Set(row.channels)], price, stock: row.stock,
      note: label(row.note, 160, false), deliveryNote: label(row.deliveryNote, 160, false),
      ...(row.legacyName ? { legacyName: label(row.legacyName, 80), legacyChannel: row.legacyChannel } : {}) };
  });
  unique(variants.map(row => row.id), '组合标识不能重复。');
  unique(variants.map(row => row.selections.join(',')), '存在重复组合，请修改选项；同一组合可以勾选多个交付渠道。');
  return { dimensions, variants };
}
