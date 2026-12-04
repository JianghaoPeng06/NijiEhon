import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotateCopy, copyFields, editCopy, pageBody, pageFile, sitePages } from '../tools/admin/site-copy.mjs';

test('site copy changes text and dates without replacing links, layout or controls', () => {
  const page = sitePages.terms;
  const html = '<header>固定导航</header><main id="main-content">\n<article><h1>服务条款</h1><h2 id="refunds">退款</h2>' +
    '<p class="hint">请 <a href="https://t.me/NijiEhon">联系 &amp; 核对</a>。</p>' +
    '<time datetime="2026-12-04">2026 年 12 月 4 日</time><img src="photo.png" alt="旧描述">' +
    '<script>const unchanged = "fixed";</script></article>\n</main><footer>固定版本</footer>';
  const content = pageBody(page, () => html);
  const { chapters, fields } = copyFields(page, content);
  assert.deepEqual(chapters.map(chapter => chapter.anchor), ['', 'refunds']);
  assert.equal(editCopy(page, content, {}), content);
  const annotated = annotateCopy(page, content);
  assert.equal(annotated.replaceAll(/<!--admin-copy:\d+-->|data-admin-copy-attribute="\d+" /g, ''), content);
  assert.match(annotated, /data-admin-copy-attribute="\d+" datetime="2026-12-04"/);
  assert.match(annotated, /data-admin-copy-attribute="\d+" alt="旧描述"/);
  const field = value => fields.find(item => item.value === value).id;
  const updates = {
    [field('联系 & 核对')]: '<客服> & 售后',
    [field('2026-12-04')]: '2026-12-16',
    [field('旧描述')]: '照片 "样例"'
  };
  const edited = editCopy(page, content, updates);
  assert.equal(pageFile(page, edited, () => html), html
    .replace('联系 &amp; 核对', '&lt;客服&gt; &amp; 售后')
    .replace('datetime="2026-12-04">2026 年 12 月 4 日', 'datetime="2026-12-16">2026 年 12 月 16 日')
    .replace('alt="旧描述"', 'alt="照片 &quot;样例&quot;"'));
  assert.throws(() => editCopy(page, content, { 999: '未知字段' }), /字段无效/);
  assert.throws(() => editCopy(page, content, { [field('2026-12-04')]: '2026-02-31' }), /有效的日期/);
});
