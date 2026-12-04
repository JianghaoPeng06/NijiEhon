import { parseFragment } from 'parse5';

export const sitePages = {
  terms: { title: '服务条款', file: 'terms.html' },
  privacy: { title: '隐私政策', file: 'privacy.html' },
  statement: { title: '声明', file: 'statement.html' },
  design: { title: '设计规范', file: 'tools/admin/design.html', fragment: true, sections: ['h2', 'h3'] },
  'usage-guides': { title: '使用指南', file: 'tools/admin/usage-guides.html', fragment: true }
};

const mainBody = /(<main\b[^>]*>)([\s\S]*?)(<\/main>)/;
const fieldLabel = {
  h1: '页面标题', h2: '章节标题', h3: '小标题', h4: '小标题', h5: '小标题',
  a: '链接文字', button: '按钮文字', li: '列表文字', time: '显示日期', th: '表头', td: '表格文字',
  label: '表单标签', legend: '表单标题', caption: '表格标题', figcaption: '图注', summary: '折叠标题',
  code: '代码示例', dt: '术语', dd: '说明', p: '正文'
};
const excluded = new Set(['script', 'style', 'template']);
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function pageBody(page, read) {
  const html = read(page.file);
  if (page.fragment) return html;
  const body = mainBody.exec(html)?.[2];
  if (body === undefined) throw new Error(`找不到「${page.title}」的正文。`);
  return body;
}

export function pageFile(page, content, read) {
  return page.fragment ? content : read(page.file).replace(mainBody, (_, open, previous, close) => open + content + close);
}

function plainText(node) {
  return node.value ?? (node.childNodes || []).map(plainText).join('');
}

export function copyFields(page, content) {
  const chapters = [];
  const fields = [];
  const chapterTags = page.sections || ['h2'];
  let chapter = { title: '页首', anchor: '', fields: [] };
  chapters.push(chapter);

  function add(location, field, format, attributeOffset) {
    const value = { id: fields.length, ...field };
    chapter.fields.push(value);
    fields.push({ ...value, start: location.startOffset, end: location.endOffset, format, attributeOffset });
  }

  function visit(node, label = '文案') {
    if (excluded.has(node.tagName)) return;
    const location = node.sourceCodeLocation;
    if (chapterTags.includes(node.tagName) && location) {
      const title = plainText(node).replace(/\s+/g, ' ').trim();
      const anchor = node.attrs.find(item => item.name === 'id')?.value || '';
      chapter = { title, anchor, fields: [] };
      chapters.push(chapter);
    }
    if (node.nodeName === '#text' && location && node.value.trim()) {
      const raw = content.slice(location.startOffset, location.endOffset);
      const leading = raw.match(/^\s*/)[0];
      const trailing = raw.match(/\s*$/)[0];
      add(location, { label, value: node.value.trim(), required: true }, text => leading + escape(text) + trailing);
      return;
    }
    const alt = node.attrs?.find(item => item.name === 'alt');
    if (alt && location?.attrs?.alt) {
      add(location.attrs.alt, { label: '图片替代文字', value: alt.value, required: false }, text => `alt="${escape(text)}"`, location.attrs.alt.startOffset);
    }
    const day = node.tagName === 'time' && node.attrs.find(item => item.name === 'datetime')?.value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(day || '') && location?.attrs?.datetime && node.childNodes.length === 1 && node.childNodes[0].nodeName === '#text') {
      const { startOffset, endOffset } = location.attrs.datetime;
      const label = node.childNodes[0].sourceCodeLocation;
      add(location, { label: '日期', value: day, required: true, type: 'date' }, text => {
        const date = new Date(text);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
          throw new Error('请填写有效的日期。');
        }
        const [year, month, day] = text.split('-').map(Number);
        return content.slice(location.startOffset, startOffset) + `datetime="${text}"` +
          content.slice(endOffset, label.startOffset) + `${year} 年 ${month} 月 ${day} 日` + content.slice(label.endOffset, location.endOffset);
      }, startOffset);
      return;
    }
    for (const child of node.childNodes || []) visit(child, fieldLabel[node.tagName] || label);
  }
  visit(parseFragment(content, { sourceCodeLocationInfo: true }));
  return { chapters: chapters.filter(item => item.fields.length), fields };
}

export function annotateCopy(page, content) {
  const { fields } = copyFields(page, content);
  const markers = fields.map(({ id, start, attributeOffset }) => attributeOffset === undefined
    ? { offset: start, value: `<!--admin-copy:${id}-->` }
    : { offset: attributeOffset, value: `data-admin-copy-attribute="${id}" ` });
  for (const { offset, value } of markers.sort((a, b) => b.offset - a.offset)) {
    content = content.slice(0, offset) + value + content.slice(offset);
  }
  return content;
}

export function editCopy(page, content, updates) {
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) throw new Error('文案修改格式不正确。');
  const { fields } = copyFields(page, content);
  const patches = [];
  for (const [id, raw] of Object.entries(updates)) {
    const field = /^\d+$/.test(id) && fields[Number(id)];
    if (!field || String(field.id) !== id || typeof raw !== 'string' || raw.length > 12000) throw new Error('文案字段无效或过长。');
    const text = raw.trim();
    if (field.required && !text) throw new Error(`「${field.label}」不能为空。`);
    if (text !== field.value) patches.push({ ...field, text });
  }
  for (const { start, end, format, text } of patches.sort((a, b) => b.start - a.start)) {
    content = content.slice(0, start) + format(text) + content.slice(end);
  }
  return content;
}
