import { editVariants } from './variant-editor.js';
import { contentSlug, contentSlugs, pageRoute, route, slugPattern } from './slug.js';
import { mountCopyEditor } from './site-copy-editor.js';

const get = selector => document.querySelector(selector);
const main = get('#main');
const filter = get('#filter');
const records = get('#records');
const notice = get('#status');
const generate = get('#generate');
const save = get('#save');
const previewPanel = get('#preview');
const previewFrame = previewPanel.querySelector('iframe');
const previewStage = get('.preview-stage');
const previewViewport = get('.preview-viewport');
const previewModes = [...previewPanel.querySelectorAll('[data-preview-width]')];
let previewWidth = Number(previewModes[0].dataset.previewWidth);
let state;
let tab = 'products';
let selected;
let sitePages = [];
let copyChapter = 0;
let dirty = false;
let busy = false;
let noticeTimer;

const names = { products: '商品', articles: '文章' };
const labels = {
  products: { draft: '草稿', published: '上架', archived: '下架' },
  articles: { draft: '草稿', published: '发布', archived: '撤下' }
};

function flash(message, error = false) {
  clearTimeout(noticeTimer);
  notice.hidden = !message;
  notice.textContent = message;
  notice.classList.toggle('error', error);
  if (!error) noticeTimer = setTimeout(() => { notice.hidden = true; }, 7500);
}

async function api(path, options) {
  const response = await fetch(`/api/${path}`, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function post(path, values) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: state.revision, ...values }) });
}

function acceptNavigation() {
  if (busy) return false;
  return !dirty || window.confirm('这次修改还未保存。放弃后继续？');
}

function status(item) {
  if (tab === 'articles' && item.status === 'published' && Date.parse(item.date) > Date.now()) return '计划发布';
  return labels[tab][item.status];
}

function drawList() {
  const copy = tab === 'sitePages';
  get('#collection').hidden = !names[tab] && !copy;
  if (!names[tab] && !copy) return;
  get('#new').hidden = copy;
  if (copy) {
    get('#list-title').textContent = '站点文案';
    const query = filter.value.trim().toLowerCase();
    const buttons = sitePages.filter(page => `${page.title} ${page.id}`.toLowerCase().includes(query)).map(page => {
      const link = document.createElement('a');
      link.href = `/?site-page=${page.id}`;
      link.className = 'record site-copy-record';
      if (page.id === selected) link.setAttribute('aria-current', 'page');
      const title = document.createElement('span');
      title.className = 'record-title';
      title.textContent = page.title;
      const path = document.createElement('small');
      path.textContent = `/${page.id}`;
      link.append(title, path);
      link.onclick = event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (page.id === selected || !acceptNavigation()) return;
        selected = page.id;
        copyChapter = 0;
        draw();
      };
      return link;
    });
    records.replaceChildren(...buttons);
    if (!buttons.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = '没有匹配的页面。';
      records.append(empty);
    }
    return;
  }
  const all = state.data[tab];
  get('#list-title').textContent = `${names[tab]} · ${all.length}`;
  get('#new').textContent = tab === 'articles' ? '＋ 写新文章' : '＋ 新建商品';
  const term = filter.value.trim().toLowerCase();
  const list = all.filter(item => [item.title, item.author, item.keywords, item.category, ...(item.tags || [])].filter(Boolean).some(value => value.toLowerCase().includes(term))).map(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'record';
    button.disabled = busy;
    if (item.slug === selected) button.setAttribute('aria-current', 'true');
    const title = document.createElement('span');
    title.className = 'record-title';
    title.textContent = item.title;
    const subtitle = document.createElement('small');
    subtitle.textContent = [status(item), item.pinned ? '置顶' : '', item.date ? new Date(item.date).toLocaleDateString('zh-CN') : ''].filter(Boolean).join(' · ');
    const thumb = document.createElement('span');
    thumb.className = 'record-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    if (item.image) {
      const image = document.createElement('img');
      image.src = `/preview/${item.image}`;
      image.alt = '';
      image.loading = 'lazy';
      thumb.append(image);
    }
    const label = document.createElement('span');
    label.className = 'record-label';
    label.append(title, subtitle);
    button.append(thumb, label);
    button.onclick = () => {
      if (item.slug === selected || !acceptNavigation()) return;
      selected = item.slug;
      draw();
    };
    return button;
  });
  records.replaceChildren(...list);
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = term ? '没有匹配的内容。' : '还没有记录。';
    records.append(empty);
  }
}

const statusField = '<label>状态<select name="status"><option value="draft">草稿</option><option value="published"></option><option value="archived"></option></select></label>';
const englishTitleField = label => `<label>${label}<input name="englishTitle" maxlength="100" placeholder="选填" aria-describedby="english-title-hint"><span class="hint" id="english-title-hint">填入英文后，自动生成网址时优先使用。</span></label>`;
const productInfo = `
  <label>商品名称<input name="title" maxlength="100" required></label>
  ${englishTitleField('英文商品名称')}
  ${statusField}<p class="hint">草稿仅供浏览，上架可购买，下架后隐藏。</p>
  <label>简介<textarea name="summary" rows="2" maxlength="500"></textarea></label>
  <label>商品要点<textarea name="highlights" rows="3" maxlength="160" placeholder="每行一条"></textarea><span class="hint">条目显示在商品标题下方。每行填写「项目｜数值」可排成套餐表。留空时显示简介。</span></label>`;
const keywords = '<label>搜索关键词<input name="keywords" maxlength="200" placeholder="多个关键词用空格分隔"></label>';
const weight = `<label>推荐权重<select name="weight"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select><span class="hint">仅用于商品推荐，5 优先于 1。</span></label>`;
const productMetadata = `
  <div class="pair"><label>地区<input name="region" maxlength="32" list="regions"></label><label>分类<input name="category" maxlength="32" list="categories"></label></div>
  <datalist id="regions"></datalist><datalist id="categories"></datalist>`;
const productPurchase = `
  <div class="pair"><label>价格类型<select name="priceMode"><option value="hidden">价格待公布</option><option value="priced">按组合定价</option></select></label>${weight}</div>
  <div id="prices" class="fields" hidden>
    <label>计价单位<input name="unit" maxlength="16" placeholder="例如 月、件，选填"></label>
  </div>
  <div id="variants"></div>
  <label class="check"><input name="sample" type="checkbox">标记为样例商品</label>`;
const productDescription = `
  <label>商品说明<textarea name="body" rows="6" maxlength="40000"></textarea><span class="hint">用空行分开段落，可以用 #、- 或 &gt; 开头写小标题、列表和引用。</span></label>
  <label>通用交付说明<input name="delivery" maxlength="150" placeholder="选填，例如发货时间；渠道在可售组合中勾选"></label>
  <label>购买须知<textarea name="notice" rows="3" maxlength="2000"></textarea></label>
  <label>官方网站<input name="url" type="url" placeholder="https://" maxlength="2000"></label>`;
const articleInfo = `
  <div class="pair article-pair">${statusField}<label>作者<input name="author" type="text" maxlength="80" placeholder="NIJIEHON"></label></div>
  <div class="pair article-pair"><label>发布时间<input name="date" type="datetime-local" aria-describedby="timezone"></label><label>阅读时间（分钟）<input name="read" type="number" min="1" max="300" placeholder="自动估算"></label>
  <p class="hint" id="timezone"></p></div>
  <label class="check"><input name="pinned" type="checkbox">置顶</label>`;
const articleTitle = `
  <label>标题<input name="title" maxlength="100" required></label>
  ${englishTitleField('英文标题')}
  <label>导语<textarea name="summary" rows="2" maxlength="500"></textarea></label>`;
const articleDetails = `
  <label>标签<input name="tags" placeholder="输入标签，用逗号分隔"><span class="hint">标签显示在文章页，也可在网站搜索中查找。</span></label>
  <fieldset id="related"><legend>相关商品</legend></fieldset>`;
const posterFields = `
  <label>图片描述<input name="alt" maxlength="180" required></label>
  <label>垂直裁切位置<select name="position"><option value="top">靠上</option><option value="center">居中</option><option value="bottom">靠下</option></select></label>
  <p class="hint">首页使用原图，按 16:9 裁切显示。可调节垂直位置保留照片主体。</p>`;

function inputOptions(id, values) {
  get(id).replaceChildren(...[...new Set(values.filter(Boolean))].map(value => {
    const option = document.createElement('option');
    option.value = value;
    return option;
  }));
}

function localDate(date) {
  const instant = new Date(date);
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function useImage(field, imageSource, setImage, { role, position }) {
  const input = field.querySelector('.upload input');
  const image = field.querySelector('.image-shot img');
  const placeholder = image.nextElementSibling;
  const remove = field.querySelector('.remove-image');
  const info = field.querySelector('.upload-status');
  const fullSize = document.createElement('a');
  fullSize.className = 'button secondary';
  fullSize.textContent = '查看原图';
  fullSize.target = '_blank';
  fullSize.rel = 'noopener';
  remove.before(fullSize);
  info.setAttribute('role', 'status');
  remove.hidden = Boolean(position);
  let upload;
  const size = bytes => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  function redrawImage() {
    const source = imageSource();
    image.hidden = !source;
    placeholder.hidden = Boolean(source);
    fullSize.hidden = !source;
    if (source) fullSize.href = `/preview/${source}`;
    else fullSize.removeAttribute('href');
    const card = role === 'cover' && upload?.image === source ? upload.display : null;
    if (source) image.src = `/preview/${card?.path || source}`;
    else image.removeAttribute('src');
    if (position) image.style.objectPosition = `center ${position()}`;
    remove.disabled = !source;
  }
  input.onchange = async () => {
    const [file] = input.files;
    if (!file || busy) return;
    setBusy(true);
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('图片须小于或等于 10 MB。');
      info.textContent = '正在处理图片…';
      const bitmap = await createImageBitmap(file);
      bitmap.close();
      upload = await api('upload?' + new URLSearchParams({ role }), { method: 'POST', body: file });
      const { original, display } = upload;
      const dimensions = `${original.width} × ${original.height} 像素`;
      info.textContent = `原图 ${dimensions} · ${size(original.bytes)}${display ? ` ｜ 卡片 ${display.width} px · ${size(display.bytes)}` : ' · 已保留'}`;
      setImage(upload.image);
      redrawImage();
    } catch (error) {
      info.textContent = '';
      flash(error.message, true);
    } finally {
      input.value = '';
      setBusy(false);
    }
  };
  remove.onclick = () => {
    if (busy) return;
    setImage('');
    info.textContent = '';
    redrawImage();
  };
  return redrawImage;
}

function mountImage(container, label, getImage, setImage, options) {
  const field = get('#image-field').content.firstElementChild.cloneNode(true);
  field.querySelector('legend').textContent = label;
  field.querySelector('[name=image]').remove();
  container.append(field);
  return useImage(field, getImage, setImage, options);
}

function editProductImages(container, record, markDirty) {
  const photos = record?.image
    ? [{ image: record.image, alt: record.imageAlt }, ...(record.gallery || []).map(photo => ({ ...photo }))]
    : [{ image: '', alt: '' }];
  const list = document.createElement('div');
  list.className = 'fields';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'secondary';
  add.textContent = '添加商品图';
  const refreshAdd = () => { add.disabled = photos.length >= 30 || photos.some(photo => !photo.image); };
  add.onclick = () => {
    if (busy) return;
    photos.push({ image: '', alt: '' });
    draw();
    list.lastElementChild.querySelector('input[type=file]').focus();
  };
  function draw() {
    list.replaceChildren(...photos.map((photo, index) => {
      const row = document.createElement('div');
      row.className = 'card-image-field fields';
      const redraw = mountImage(row, index ? `第 ${index + 1} 张商品图` : '第 1 张商品图 · 商品卡片封面',
        () => photo.image, source => {
          if (!source && photos.length > 1) {
            photos.splice(index, 1);
            draw();
          } else photo.image = source;
          refreshAdd();
          markDirty();
        }, { role: 'product' });
      redraw();
      row.insertAdjacentHTML('beforeend', '<label>图片描述<input maxlength="180" placeholder="简要描述图片，供读屏使用"></label><div class="image-reorder"><button type="button" class="secondary">上移</button><button type="button" class="secondary">下移</button></div>');
      const description = row.querySelector('input[maxlength]');
      description.value = photo.alt || '';
      description.oninput = () => { photo.alt = description.value; };
      const buttons = [...row.querySelectorAll('.image-reorder button')];
      buttons.forEach((button, direction) => {
        const target = index + (direction ? 1 : -1);
        button.disabled = target < 0 || target >= photos.length;
        button.onclick = () => {
          if (busy) return;
          [photos[index], photos[target]] = [photos[target], photos[index]];
          draw();
          markDirty();
          const reordered = [...list.children[target].querySelectorAll('.image-reorder button')];
          (reordered[direction].disabled ? reordered[1 - direction] : reordered[direction]).focus();
        };
      });
      return row;
    }));
    refreshAdd();
  }
  container.append(list, add);
  draw();
  return photos;
}

const blockTypes = {
  text: '段落', heading: '小标题', subheading: '次级小标题', quote: '引用',
  list: '项目列表', ordered: '编号列表', image: '图片', cover: '用卡片封面', divider: '分隔线', html: 'HTML'
};
const blockTypeOptions = Object.entries(blockTypes).map(([type, label]) => `<option value="${type}">${label}</option>`).join('');

function editBlocks(container, existing, markDirty) {
  const blocks = existing?.length ? existing.map(block => ({ ...block })) : [{ type: 'text' }];
  const list = document.createElement('div');
  list.className = 'block-list';
  const add = document.createElement('div');
  add.className = 'block-add';
  container.className = 'body-editor';
  container.innerHTML = '<p class="hint">拖动模块左侧的手柄或用箭头排序。粘贴带空行的文字会自动拆成段落。</p>';
  container.append(list, add);
  let dragged = null;

  function focusBlock(index) {
    const row = list.children[index];
    const field = row.querySelector('.block-content input, .block-content textarea') || row.querySelector('select');
    field.focus();
  }

  function insert(index, type) {
    if (busy) return;
    if (blocks.length >= 100) return flash('正文最多可包含 100 个内容块。', true);
    blocks.splice(index, 0, { type });
    markDirty();
    drawBlocks();
    focusBlock(index);
  }

  function move(index, target) {
    if (busy || target === index) return;
    blocks.splice(target, 0, blocks.splice(index, 1)[0]);
    markDirty();
    drawBlocks();
    list.children[target].querySelector('select').focus();
  }

  function drawBlocks() {
    list.replaceChildren(...blocks.map((block, index) => {
      const row = document.createElement('fieldset');
      row.className = 'body-block fields';
      row.dataset.index = index;
      row.innerHTML = `<div class="block-tools"><div class="block-kind"><span class="block-grip" draggable="true" aria-hidden="true" title="拖动排序">⠿</span><select aria-label="第 ${index + 1} 个正文模块的类型">${blockTypeOptions}</select></div><div>
        <button type="button" data-block="up" aria-label="上移" title="上移">↑</button><button type="button" data-block="down" aria-label="下移" title="下移">↓</button><button type="button" data-block="insert" aria-label="在下方插入段落" title="在下方插入段落">＋</button><button type="button" data-block="remove" aria-label="移除内容块" title="移除内容块">×</button></div></div><div class="block-content fields"></div>`;
      const select = row.querySelector('select');
      select.value = block.type;
      select.onchange = () => {
        if (busy) return;
        block.type = select.value;
        markDirty();
        drawBlocks();
        list.children[index].querySelector('select').focus();
      };
      const up = row.querySelector('[data-block=up]');
      const down = row.querySelector('[data-block=down]');
      up.disabled = index === 0;
      down.disabled = index === blocks.length - 1;
      up.onclick = () => move(index, index - 1);
      down.onclick = () => move(index, index + 1);
      row.querySelector('[data-block=insert]').onclick = () => insert(index + 1, 'text');
      row.querySelector('[data-block=remove]').onclick = () => {
        if (busy) return;
        blocks.splice(index, 1);
        markDirty();
        drawBlocks();
        (list.children[Math.min(index, blocks.length - 1)]?.querySelector('select') || add.firstElementChild).focus();
      };
      const content = row.querySelector('.block-content');
      if (block.type === 'image' || block.type === 'cover') {
        if (block.type === 'image') {
          const reveal = mountImage(content, '正文图片', () => block.image, image => { block.image = image; markDirty(); }, { role: 'article' });
          reveal();
          content.insertAdjacentHTML('beforeend', '<label>图片描述<input data-key="alt" maxlength="180"></label>');
        }
        content.insertAdjacentHTML('beforeend', '<label>图注<input data-key="caption" maxlength="300"></label>');
      } else if (block.type === 'divider') {
        content.innerHTML = '<hr>';
      } else {
        const isHeading = block.type === 'heading' || block.type === 'subheading';
        content.innerHTML = `<label>${blockTypes[block.type]}${isHeading ? '<input data-key="text" maxlength="160">' : '<textarea data-key="text" rows="4" maxlength="40000"></textarea>'}</label>`;
        if (block.type === 'html') content.insertAdjacentHTML('beforeend', '<p class="hint">可写 HTML 和 CSS。脚本和表单在预览与网站上均不可用。</p>');
        if (block.type === 'list' || block.type === 'ordered') content.querySelector('textarea').placeholder = '每行一项';
      }
      for (const input of content.querySelectorAll('[data-key]')) {
        const key = input.dataset.key;
        input.value = block[key] || '';
        input.oninput = () => { block[key] = input.value; };
      }
      return row;
    }));
  }

  list.addEventListener('paste', event => {
    const input = event.target.closest('textarea[data-key=text]');
    if (!input || busy) return;
    const index = Number(input.closest('.body-block').dataset.index);
    if (blocks[index].type !== 'text') return;
    const paragraphs = (event.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n').split(/\n[^\S\n]*\n+/).map(part => part.trim()).filter(Boolean);
    if (paragraphs.length < 2 || blocks.length + paragraphs.length - 1 > 100) return;
    event.preventDefault();
    blocks[index].text = input.value.slice(0, input.selectionStart) + paragraphs.shift();
    const additions = paragraphs.map(text => ({ type: 'text', text }));
    additions.at(-1).text += input.value.slice(input.selectionEnd);
    blocks.splice(index + 1, 0, ...additions);
    markDirty();
    drawBlocks();
    const last = list.children[index + additions.length].querySelector('textarea');
    last.focus();
    last.setSelectionRange(paragraphs.at(-1).length, paragraphs.at(-1).length);
  });

  function clearDropMarker() {
    list.querySelector('[data-drop-side]')?.removeAttribute('data-drop-side');
  }

  list.addEventListener('dragstart', event => {
    if (!event.target.matches('.block-grip')) return;
    if (busy) return event.preventDefault();
    dragged = Number(event.target.closest('.body-block').dataset.index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', '');
  });
  list.addEventListener('dragover', event => {
    if (dragged === null || busy) return;
    clearDropMarker();
    const row = event.target.closest('.body-block');
    if (!row) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const box = row.getBoundingClientRect();
    row.dataset.dropSide = event.clientY < box.top + box.height / 2 ? 'before' : 'after';
  });
  list.addEventListener('dragleave', event => {
    if (!list.contains(event.relatedTarget)) clearDropMarker();
  });
  list.addEventListener('drop', event => {
    const row = event.target.closest('[data-drop-side]');
    if (dragged === null || !row || busy) return;
    event.preventDefault();
    const insertion = Number(row.dataset.index) + (row.dataset.dropSide === 'after' ? 1 : 0);
    const from = dragged;
    dragged = null;
    clearDropMarker();
    move(from, insertion > from ? insertion - 1 : insertion);
  });
  list.addEventListener('dragend', () => {
    dragged = null;
    clearDropMarker();
  });

  for (const [type, label] of Object.entries(blockTypes)) {
    const button = document.createElement('button');
    button.className = 'secondary';
    button.type = 'button';
    button.textContent = `＋ ${label}`;
    button.onclick = () => insert(blocks.length, type);
    add.append(button);
  }
  drawBlocks();
  return blocks;
}

function resizePreview() {
  if (!previewStage.clientWidth || !previewStage.clientHeight) return;
  const scale = Math.min(1, previewStage.clientWidth / previewWidth);
  previewViewport.style.width = `${previewWidth * scale}px`;
  previewFrame.style.width = `${previewWidth}px`;
  previewFrame.style.height = `${previewStage.clientHeight / scale}px`;
  previewFrame.style.transform = `scale(${scale})`;
}

new ResizeObserver(resizePreview).observe(previewStage);
for (const button of previewModes) {
  button.onclick = () => {
    previewWidth = Number(button.dataset.previewWidth);
    previewModes.forEach(mode => mode.setAttribute('aria-pressed', String(mode === button)));
    resizePreview();
  };
}

function showPreview(title, url, live, frameUrl = url) {
  previewPanel.hidden = false;
  get('#preview-title').textContent = tab === 'sitePages' ? '页面实样' : '页面预览';
  previewStage.hidden = !url && !live;
  get('.preview-note').hidden = !previewStage.hidden;
  get('.preview-modes').hidden = previewStage.hidden;
  const link = get('#preview-link');
  link.hidden = !url;
  if (url) link.href = url;
  else link.removeAttribute('href');
  previewFrame.title = `${title}预览`;
  previewFrame.src = frameUrl || 'about:blank';
  previewFrame.removeAttribute('srcdoc');
}

function editorCard(title, contents) {
  return `<section class="panel editor-card fields">${title ? `<h2 class="editor-section-title">${title}</h2>` : ''}${contents}</section>`;
}

const orderStatuses = { awaiting_payment: '待付款', expired: '付款已超时', pending_review: '待核对', paid: '已付款 / 待交付', fulfilled: '已交付', cancelled: '已取消' };
const commerceLabels = {
  product_view: '商品浏览', add_to_cart: '加购', checkout_start: '开始结账',
  order_created: '下单', payment_verified: '核账', order_fulfilled: '交付', order_api_error: '订单接口 5xx'
};
const orderMoney = cents => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', currencyDisplay: 'code' }).format(cents / 100);

function drawOrders() {
  main.innerHTML = `
  <section class="editor order-editor">
    <div class="editor-header"><div><h1>用户与订单</h1><p>查看结算时保存的清单、交易凭证和交付进度。</p></div>
    <a class="button secondary" href="https://supabase.com/dashboard/project/iwujbfmunheilhndgibz/auth/users" target="_blank" rel="noopener">查看注册用户</a></div>
    <form class="panel order-search">
      <label>数据来源<select name="mode"><option value="local">本地预览订单</option><option value="production">正式站订单</option></select></label>
      <label>搜索<input type="search" name="q" maxlength="254" placeholder="完整订单号、邮箱或 TxID"></label>
      <button class="secondary" type="submit">查询</button>
    </form>
    <section class="panel order-monitor" aria-labelledby="order-monitor-title">
      <h2 id="order-monitor-title">交易监控</h2>
      <p class="hint" data-monitor-status role="status"></p>
      <dl data-monitor-counts hidden></dl>
    </section>
    <p class="hint" role="status" data-order-message></p>
    <div class="order-results"></div>
  </section>`;
  const view = get('.order-editor');
  const form = view.querySelector('form');
  const message = view.querySelector('[data-order-message]');
  const results = view.querySelector('.order-results');
  const monitorStatus = view.querySelector('[data-monitor-status]');
  const monitorCounts = view.querySelector('[data-monitor-counts]');
  let query = 0;
  let submitting = false;
  main.scrollTop = 0;

  function drawOrder(order, mode) {
    const item = document.createElement('details');
    item.className = 'panel order-record';
    const summary = document.createElement('summary');
    for (const value of [order.orderId, orderMoney(order.cents), orderStatuses[order.status]]) {
      const cell = document.createElement('span');
      cell.textContent = value;
      summary.append(cell);
    }
    item.append(summary);
    const content = document.createElement('dl');
    const rows = [
      ['创建时间', new Date(order.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '（北京时间）'],
      ['取消时间', order.cancelledAt && new Date(order.cancelledAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '（北京时间）'],
      ['交付邮箱', order.email], ['收货信息', order.shipping],
      ['商品清单', order.items.map(line => `${line.name} · ${line.option} · ${line.channel} × ${line.quantity} · ${orderMoney(line.cents * line.quantity)}`).join('\n')],
      ['费用', `商品 ${orderMoney(order.subtotal)} · 税费 ${orderMoney(order.tax)} · 运费 ${orderMoney(order.shippingFee)}`],
      ['付款网络', order.cents ? order.networkLabel : '无需付款'], ['收款地址', order.address],
      ['交易哈希', order.txid]
    ];
    for (const [label, value] of rows) {
      if (!value) continue;
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      content.append(term, detail);
    }
    item.append(content);
    const nextStatus = { pending_review: 'paid', paid: 'fulfilled' }[order.status];
    if (nextStatus) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = nextStatus === 'paid' ? '确认已到账' : '标记已交付';
      button.onclick = async () => {
        if (submitting) return;
        submitting = button.disabled = true;
        try {
          await api('orders/status?' + new URLSearchParams({ mode }), {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: order.orderId, status: nextStatus, txid: order.txid })
          });
          await load(order.orderId);
        } catch (error) {
          message.textContent = error.message;
        } finally {
          submitting = button.disabled = false;
        }
      };
      item.append(button);
    }
    return item;
  }

  async function load(openId) {
    const current = ++query;
    const mode = form.elements.mode.value;
    const params = new URLSearchParams({ mode, q: form.elements.q.value.trim() });
    message.textContent = '正在读取订单…';
    results.replaceChildren();
    loadMonitor(mode, current);
    try {
      const { orders } = await api('orders/admin?' + params);
      if (!view.isConnected || current !== query) return;
      results.replaceChildren(...orders.map(order => {
        const item = drawOrder(order, mode);
        item.open = order.orderId === openId || orders.length === 1;
        return item;
      }));
      message.textContent = orders.length ? `显示 ${orders.length} 笔订单` : '没有符合条件的订单。';
    } catch (error) {
      if (view.isConnected && current === query) message.textContent = error.message;
    }
  }

  async function loadMonitor(mode, current) {
    monitorStatus.textContent = '正在读取统计…';
    monitorStatus.classList.remove('monitor-attention');
    monitorCounts.hidden = true;
    try {
      const { counts, queue } = await api('orders/monitor?' + new URLSearchParams({ mode }));
      if (!view.isConnected || current !== query) return;
      const oldest = queue.oldest ? '，最早待核对凭证更新于 ' +
        new Date(queue.oldest).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '（北京时间）' : '';
      monitorStatus.textContent = `待核对 ${queue.pending} 笔，超过 24 小时 ${queue.overdue} 笔${oldest}。事件为最近 7 个北京时间自然日的次数。`;
      monitorStatus.classList.toggle('monitor-attention', queue.overdue > 0 || counts.order_api_error > 0);
      monitorCounts.replaceChildren(...Object.entries(commerceLabels).map(([event, label]) => {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        const count = document.createElement('dd');
        term.textContent = label;
        count.textContent = String(counts[event] ?? 0);
        row.append(term, count);
        return row;
      }));
      monitorCounts.hidden = false;
    } catch (error) {
      if (view.isConnected && current === query) monitorStatus.textContent = error.message;
    }
  }
  form.onsubmit = event => { event.preventDefault(); load(); };
  form.elements.mode.onchange = () => load();
  load();
}

function drawCheckoutFees() {
  main.innerHTML = `
  <form id="editor" class="editor checkout-fees-editor">
    <div class="editor-header"><div><h1>税费与运费</h1><p>统一应用于购物车结算。保存后可本地预览，生成网站后发布到站点文件。</p></div><span id="editor-state" class="editor-state" hidden>未保存</span></div>
    <div class="checkout-fees-grid">
      ${editorCard('税费', `<label>统一税率（%）<input name="taxRate" type="number" min="0" max="100" step="0.01" required></label>
        <p class="hint">按商品小计计税，四舍五入到美分。</p>
        <label class="check"><input name="taxPromo" type="checkbox">税率为 0% 时显示「限时免费」</label>`)}
      ${editorCard('运费', `<label>每笔实体订单运费（USD）<input name="shippingUsd" type="number" min="0" max="999999.99" step="0.01" required></label>
        <p class="hint">填 0 时显示「Free」。纯线上交付的订单始终免运费。</p>`)}
    </div>
  </form>`;
  main.scrollTop = 0;
  const form = get('#editor');
  const { taxRate, taxPromo, shippingUsd } = form.elements;
  taxRate.value = state.data.checkoutFees.taxRate;
  taxPromo.checked = state.data.checkoutFees.taxPromo;
  shippingUsd.value = state.data.checkoutFees.shippingUsd;
  save.disabled = busy;
  form.oninput = () => {
    dirty = true;
    get('#editor-state').hidden = false;
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      state = await post('save', { collection: 'checkoutFees', values: {
        taxRate: taxRate.valueAsNumber, taxPromo: taxPromo.checked, shippingUsd: shippingUsd.valueAsNumber
      } });
      draw();
      flash('税费与运费已保存到本机。');
    } catch (error) {
      flash(error.message, true);
    } finally {
      setBusy(false);
    }
  };
}

async function drawSiteCopy({ editing = false, scroll = 0 } = {}) {
  const page = sitePages.find(item => item.id === selected);
  const preview = `/preview/${page.id}`;
  const container = document.createElement('div');
  container.className = 'site-copy-workspace';
  container.innerHTML = '<p class="placeholder">正在读取文案…</p>';
  main.replaceChildren(container);
  save.disabled = true;
  previewPanel.hidden = true;
  try {
    const { chapters, contentRevision } = await api(`site-page?page=${page.id}`);
    if (!container.isConnected) return;
    container.innerHTML = `
      <form id="editor" class="site-copy-toolbar">
        <div class="site-copy-heading"><h1></h1><span id="site-copy-url" class="hint"></span></div>
        <div class="site-copy-tools">
          <span id="editor-state" class="editor-state" hidden>未保存</span>
          <select id="site-copy-chapter" aria-label="跳到章节" hidden></select>
          <button id="site-copy-mode" class="secondary" type="button" aria-pressed="false" disabled>编辑文案</button>
        </div>
        <p id="site-copy-hint" class="hint" role="status" hidden></p>
      </form>
      <dialog id="site-copy-dialog" class="site-copy-dialog" aria-labelledby="site-copy-dialog-title">
        <form method="dialog" class="fields">
          <h2 id="site-copy-dialog-title">编辑文案</h2>
          <p class="site-copy-context" data-copy-context hidden></p>
          <div class="fields" data-copy-inputs></div>
          <div class="site-copy-dialog-actions">
            <button class="secondary" value="cancel" formnovalidate>取消</button>
            <button class="primary" value="apply">应用修改</button>
          </div>
        </form>
      </dialog>`;
    container.querySelector('h1').textContent = page.title;
    get('#site-copy-url').textContent = `/${page.id}`;
    const choice = get('#site-copy-chapter');
    const mode = get('#site-copy-mode');
    const hint = get('#site-copy-hint');
    const form = get('#editor');
    const dialog = get('#site-copy-dialog');
    chapters.forEach(({ title }, index) => choice.add(new Option(title, String(index))));
    choice.hidden = chapters.length < 2;
    choice.value = String(Math.min(copyChapter, chapters.length - 1));
    let editor;
    function showMode(active) {
      editing = active;
      editor.setEditing(active);
      mode.setAttribute('aria-pressed', String(active));
      mode.textContent = active ? '结束编辑' : '编辑文案';
      hint.textContent = '点击页面里的标题、段落或图注即可修改。';
      hint.hidden = !active;
    }
    previewFrame.onload = () => {
      const revision = previewFrame.contentDocument?.querySelector('meta[name="admin-copy-revision"]')?.content;
      if (!container.isConnected || !revision) return;
      if (revision !== contentRevision) {
        hint.textContent = '此页面已更新，请刷新后台后继续编辑。';
        hint.hidden = false;
        return;
      }
      editor = mountCopyEditor(previewFrame, chapters, dialog, changed => {
        dirty = changed;
        form.querySelector('#editor-state').hidden = !dirty;
      }, () => form.requestSubmit());
      showMode(editing);
      mode.disabled = false;
      save.disabled = busy;
      if (scroll) previewFrame.contentWindow.scrollTo(0, scroll);
    };
    if (matchMedia('(max-width: 680px)').matches && !scroll) {
      previewWidth = Number(previewModes.at(-1).dataset.previewWidth);
      previewModes.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.previewWidth) === previewWidth)));
    }
    showPreview(page.title, preview, false, `${preview}?edit=copy`);
    mode.onclick = () => showMode(!editing);
    choice.onchange = () => {
      copyChapter = Number(choice.value);
      editor?.showChapter(copyChapter);
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !dirty || !editor) return;
      setBusy(true);
      try {
        const currentScroll = previewFrame.contentWindow.scrollY;
        const { revision } = await post('save', { collection: 'sitePages', values: { id: page.id, contentRevision, updates: editor.updates } });
        state.revision = revision;
        dirty = false;
        await drawSiteCopy({ editing, scroll: currentScroll });
        flash('文案已保存到本机。生成网站后更新站点文件。');
      } catch (error) {
        flash(error.message, true);
      } finally {
        setBusy(false);
      }
    };
  } catch (error) {
    if (!container.isConnected) return;
    flash(error.message, true);
  }
}

function draw() {
  dirty = false;
  get('.workspace').dataset.module = tab;
  document.querySelectorAll('[data-tab]').forEach(button => {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  drawList();
  const current = new URL(location.href);
  if (tab === 'sitePages') current.searchParams.set('site-page', selected);
  else if (sitePages.length) current.searchParams.delete('site-page');
  if (current.href !== location.href) history.replaceState(null, '', current);
  previewFrame.onload = null;
  if (tab === 'sitePages') { drawSiteCopy(); return; }
  if (tab === 'accounts' || tab === 'checkoutFees') {
    previewPanel.hidden = true;
    previewFrame.src = 'about:blank';
    previewFrame.removeAttribute('srcdoc');
    if (tab === 'checkoutFees') { drawCheckoutFees(); return; }
    save.disabled = true;
    drawOrders();
    return;
  }
  const poster = tab === 'poster';
  const article = tab === 'articles';
  const record = poster ? state.data.poster : state.data[tab].find(item => item.slug === selected);
  const title = poster ? '首页海报' : `${record ? '编辑' : '新建'}${names[tab]}`;
  const description = poster ? '更换首页展示的 16:9 图片。' : article ? '编辑文章，右侧同步预览。' : '编辑规格和价格，右侧同步预览。';
  const preview = poster ? '/preview/index.html' : record ? `/preview/${pageRoute(tab, record)}?draft` : '';
  const imageField = `<div id="image"${article ? ' class="card-image-field"' : ''}><input type="hidden" name="image"></div>`;
  main.innerHTML = `
    <form id="editor" class="editor">
      <div class="editor-header"><div><h1>${title}</h1><p>${description}</p></div><div class="editor-tools"><span id="editor-state" class="editor-state" hidden>未保存</span>${record && !poster ? `<button id="delete-record" class="secondary danger" type="button">删除${names[tab]}</button>` : ''}</div></div>
      ${poster ? editorCard('海报与裁切', imageField + posterFields) : `
        ${article
          ? editorCard('标题和导语', articleTitle)
          : editorCard('基本信息', productInfo + productMetadata)}
        ${editorCard('页面网址', `<div class="page-slug-field">
          <label for="page-slug-input">网址标识</label>
          <div class="page-slug-row">
            <input id="page-slug-input" name="pageSlug" maxlength="60" pattern="${slugPattern.source}" autocomplete="off" spellcheck="false" aria-describedby="page-address-hint page-address-preview">
            <button id="generate-page-slug" class="secondary" type="button">自动生成</button>
          </div>
          </div>
          <p class="hint" id="page-address-hint">可使用小写字母、数字和连字符。${record ? '留空沿用现有网址。修改并生成网站后，旧网址会跳转到新网址。' : '留空将在保存时自动生成。'}</p>
          <output id="page-address-preview" class="hint" for="page-slug-input" hidden></output>`)}
        ${article
          ? editorCard('基本信息', articleInfo)
            + editorCard('文章封面', imageField + '<label>图片描述<input name="imageAlt" maxlength="180" placeholder="简要描述图片，供读屏使用"></label><p class="hint">封面用于文章卡片。正文需要图片时，添加「图片」或「用卡片封面」模块。放在第一块会作为正文首图。</p>')
            + editorCard('正文', '<div id="article-blocks"></div>') + editorCard('标签与相关商品', articleDetails)
          : editorCard('商品图片', '<div id="product-images" class="fields"></div>') + editorCard('价格与规格', productPurchase) + editorCard('说明与交付', productDescription)}
        ${editorCard('搜索', keywords)}
      `}
    </form>`;
  main.scrollTop = 0;
  showPreview(title, preview, !poster);
  save.disabled = busy;
  const form = get('#editor');
  const reserved = poster ? null : contentSlugs(state.data, tab, record?.slug);
  const savedPageSlug = record?.pageSlug ?? record?.slug ?? '';
  let blocks;
  let productPhotos;
  let variantEditor;
  let timer;
  let previewVersion = 0;
  const markDirty = () => {
    dirty = true;
    get('#editor-state').hidden = false;
    if (!poster) schedulePreview();
  };
  const redrawImage = (poster || article) ? mountImage(get('#image'), poster ? '海报图片' : '卡片封面（发布必填）',
    () => form.elements.image.value, image => { form.elements.image.value = image; markDirty(); },
    poster ? { role: 'poster', position: () => form.elements.position.value } : { role: 'cover' }) : null;
  if (poster) form.elements.position.onchange = redrawImage;
  if (record) {
    for (const [key, value] of Object.entries(record)) {
      const target = form.elements.namedItem(key);
      if (!target) continue;
      if (key === 'pinned' || key === 'sample') target.checked = value;
      else if (key === 'tags') target.value = value.join('，');
      else target.value = key === 'date' && value ? localDate(value) : value ?? '';
    }
  }
  redrawImage?.();
  if (!poster) {
    form.elements.pageSlug.value = savedPageSlug;
    get('#generate-page-slug').onclick = () => {
      const field = form.elements.pageSlug;
      const candidate = suggestedPageSlug();
      if (busy || !candidate || field.value === candidate) return;
      field.value = candidate;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    for (const option of form.elements.status.options) option.textContent = labels[tab][option.value];
    if (article) {
      blocks = editBlocks(get('#article-blocks'), record?.blocks, markDirty);
      get('#timezone').textContent = `发布时间按本机时区填写（${Intl.DateTimeFormat().resolvedOptions().timeZone}）。`;
      for (const product of state.data.products) {
        const label = document.createElement('label');
        label.className = 'check';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.name = 'related';
        input.value = product.slug;
        input.checked = record?.related.includes(product.slug) ?? false;
        label.append(input, product.title);
        get('#related').append(label);
      }
    } else {
      productPhotos = editProductImages(get('#product-images'), record, markDirty);
      if (!record) form.elements.weight.value = '3';
      variantEditor = editVariants(get('#variants'), record, () => form.elements.priceMode.value === 'priced', markDirty, flash);
      inputOptions('#regions', state.data.products.map(item => item.region));
      inputOptions('#categories', state.data.products.map(item => item.category));
    }
    function refreshStatus() {
      const published = form.elements.status.value === 'published';
      for (const field of article ? ['date'] : ['region', 'category', 'summary']) form.elements[field].required = published;
      if (article && published && !form.elements.date.value) form.elements.date.value = localDate(new Date());
      if (!article) {
        get('#prices').hidden = form.elements.priceMode.value === 'hidden';
        variantEditor.drawRows();
      }
    }
    form.elements.status.onchange = refreshStatus;
    if (!article) form.elements.priceMode.onchange = refreshStatus;
    refreshStatus();
    refreshPageAddress();
  }

  function suggestedPageSlug() {
    return contentSlug(tab, form.elements.title.value, form.elements.englishTitle.value, reserved);
  }

  function refreshPageAddress() {
    const field = form.elements.pageSlug;
    const candidate = suggestedPageSlug();
    const fallback = savedPageSlug || candidate;
    const address = field.value || fallback;
    field.placeholder = fallback || '随标题自动生成';
    get('#generate-page-slug').disabled = !candidate;
    field.setCustomValidity(reserved.has(address) ? '此网址标识已被使用，请换一个。' : '');
    const output = get('#page-address-preview');
    output.hidden = !slugPattern.test(address);
    output.value = output.hidden ? '' : '/' + route(tab, address).slice(0, -5);
  }

  function valuesFromForm() {
    const fields = new FormData(form);
    const values = Object.fromEntries(fields);
    if (article) {
      values.pinned = fields.has('pinned');
      values.related = fields.getAll('related');
      values.blocks = blocks;
      if (values.date && (!record?.date || values.date !== localDate(record.date))) values.date = new Date(values.date).toISOString();
      else if (values.date) values.date = record.date;
    } else if (!poster) {
      values.images = productPhotos;
      values.sample = fields.has('sample');
      values.variants = variantEditor.variants;
      values.dimensions = variantEditor.dimensions;
    }
    return values;
  }

  function schedulePreview() {
    clearTimeout(timer);
    const version = ++previewVersion;
    timer = setTimeout(async () => {
      if (!form.isConnected) return;
      try {
        const { html } = await post(article ? 'preview-article' : 'preview-product', { values: valuesFromForm(), original: record?.slug });
        if (version !== previewVersion || !form.isConnected) return;
        get('.preview-note').hidden = true;
        const frame = previewFrame;
        const scroll = frame.contentWindow?.scrollY || 0;
        frame.addEventListener('load', () => {
          if (form.isConnected && frame.srcdoc === html) frame.contentWindow.scrollTo(0, scroll);
        }, { once: true });
        frame.srcdoc = html;
      } catch (error) {
        if (version !== previewVersion || !form.isConnected) return;
        const note = get('.preview-note');
        note.textContent = '预览尚未更新。' + error.message;
        note.hidden = false;
      }
    }, 400);
  }

  if (!poster && !record) schedulePreview();
  form.oninput = () => {
    if (!poster) refreshPageAddress();
    markDirty();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    if (article && form.elements.status.value === 'published' && !form.elements.image.value) {
      flash('请为文章添加卡片封面后再发布。', true);
      get('#image input[type=file]').focus();
      return;
    }
    setBusy(true);
    try {
      state = await post('save', { collection: tab, values: valuesFromForm(), original: selected ?? null });
      if (!poster) selected = state.selected;
      const scroll = main.scrollTop;
      draw();
      main.scrollTop = scroll;
      flash('已保存到本机。');
    } catch (error) {
      flash(error.message, true);
    } finally {
      setBusy(false);
    }
  };
  const remove = get('#delete-record');
  if (remove) remove.onclick = async () => {
    const message = article ? '文章会从本机内容移除，已有网址将显示已撤下。' : '商品及其文章关联会从本机内容移除，已有网址将显示已下架。';
    if (busy || !window.confirm(`删除「${record.title}」？${message}${dirty ? '\n当前未保存的修改也会丢弃。' : ''}`)) return;
    setBusy(true);
    try {
      state = await post(article ? 'delete-article' : 'delete-product', { slug: record.slug });
      selected = state.selected;
      draw();
      flash(`${article ? '文章' : '商品'}已从本机移除。生成网站后更新网页。`);
    } catch (error) {
      flash(error.message, true);
    } finally {
      setBusy(false);
    }
  };
}

function setBusy(active) {
  busy = active;
  generate.disabled = active || !state;
  save.disabled = active || !get('#editor');
  document.querySelectorAll('[data-tab], #new, #delete-record').forEach(button => { button.disabled = active; });
  if (state) drawList();
}

async function generateSite() {
  if (busy) return;
  if (dirty) {
    flash('请先保存当前修改。', true);
    return;
  }
  setBusy(true);
  flash('正在生成并检查页面…');
  clearTimeout(noticeTimer);
  try {
    const { files } = await post('generate');
    state = await api('state');
    const summary = files.length ? `已生成并检查 ${files.length} 个文件。` : '检查通过，生成文件已是最新。';
    flash(`${summary}请在 GitHub Desktop 审核改动，提交后推送。`);
  } catch (error) {
    flash(error.message, true);
  } finally {
    setBusy(false);
  }
}

document.querySelectorAll('[data-tab]').forEach(button => {
  button.onclick = () => {
    if (!state || tab === button.dataset.tab || !acceptNavigation()) return;
    tab = button.dataset.tab;
    selected = tab === 'sitePages' ? sitePages[0].id : state.data[tab]?.[0]?.slug;
    copyChapter = 0;
    filter.value = '';
    draw();
  };
});
get('#new').onclick = () => {
  if (!acceptNavigation()) return;
  selected = undefined;
  draw();
  get('[name=title]').focus();
};
filter.oninput = drawList;
generate.onclick = generateSite;
window.addEventListener('beforeunload', event => { if (dirty) event.preventDefault(); });
window.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && get('#editor') && !busy) {
    event.preventDefault();
    get('#editor').requestSubmit();
  }
});

try {
  state = await api('state');
  sitePages = Array.isArray(state.sitePages) ? state.sitePages : [];
  get('[data-tab="sitePages"]').hidden = !sitePages.length;
  const openPage = new URLSearchParams(location.search).get('site-page');
  if (sitePages.some(page => page.id === openPage)) { tab = 'sitePages'; selected = openPage; }
  else selected = state.data.products[0]?.slug;
  draw();
  setBusy(false);
  if (!sitePages.length) flash('本机后台进程需要更新。可先编辑商品和文章，重新打开「NIJIEHON 后台」快捷方式可恢复站点文案。', true);
} catch (error) {
  main.querySelector('.placeholder').textContent = error.message;
  flash(error.message, true);
}
