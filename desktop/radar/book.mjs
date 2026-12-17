// Limits are in UTF-16 units (the same measure used by String.length).
const CHAPTER_LIMIT = 12000;
const BLOCK_LIMIT = 800;
const heading = /^(?:第\s*[零〇一二两三四五六七八九十百千万廿壹贰叁肆伍陆柒捌玖拾佰仟\d０-９]+\s*[章回节卷篇集]|序章|楔子|引子|尾声|终章|后记|番外[一二三四五六七八九十\d]*)(?:[\s：:、·—-][^。]*|(?![的了是有在中里就才也却又])[^。！？!?，,；;“”]*)$/u;

// Prefer paragraph/sentence boundaries, but even an unpunctuated paste must progress.
function* chunks(text, limit) {
  let start = 0;
  while (text.length - start > limit) {
    let end = start + limit;
    const window = text.slice(start + limit / 2, end);
    const boundary = Math.max(window.lastIndexOf('\n'), window.search(/[。！？；…][”」』]?[^。！？；…]*$/u));
    if (boundary >= 0) {
      end = start + limit / 2 + boundary + 1;
      if (end < start + limit && /[”」』]/u.test(text[end])) end++;
    } else if (/[\uD800-\uDBFF]/u.test(text[end - 1])) {
      end--;
    }
    yield text.slice(start, end);
    start = end;
  }
  if (start < text.length) yield text.slice(start);
}

export function splitBook(text) {
  const chapters = [];
  let title = '';
  let lines = [];
  function flush(fallback) {
    const body = lines.join('\n').trim();
    lines = [];
    let part = 0;
    for (const piece of chunks(body, CHAPTER_LIMIT)) {
      const suffix = body.length > CHAPTER_LIMIT ? `（分段 ${++part}）` : '';
      chapters.push({ title: (title || fallback) + suffix, text: piece });
    }
  }
  for (const line of text.replace(/^\uFEFF/u, '').split(/\r\n?|\n/u)) {
    const candidate = line.trim().replace(/^#{1,6}\s+/u, '');
    if (candidate.length <= 80 && heading.test(candidate)) {
      flush('章前文字');
      title = candidate;
    } else {
      lines.push(line);
    }
  }
  flush('正文');
  return chapters;
}

const transition = /^(次日清晨|第二天早晨|第二天|次日|翌日|当晚|当天夜里|清晨|凌晨|深夜|傍晚|午夜|与此同时|另一边|片刻后|不久后|[一二三四五六七八九十几数\d]+(?:年|天|个月|小时|分钟)后)(?=[，,。：:\s]|$)/u;
const divider = /^(?:\*{3,}|-{3,}|—{2,}|…{2,})$/u;
const speech = /^([\p{Script=Han}]{1,4}?)(?:轻声|低声|大声|冷冷|笑着|急忙)?(?:说道|说|问道|问|答道|回答|喊道|喊|叫道|道)[：:，,。！!]?$/u;

function attribution(before, after) {
  const prefix = before.trim().split(/[。！？；]/u).at(-1);
  const suffix = after.trim().match(/^[^。！？；，,：:]{1,12}[。！？；，,：:]?/u)?.[0];
  const name = speech.exec(prefix)?.[1] || (before.trim() ? null : speech.exec(suffix)?.[1]);
  if (!name || name.length < 2 || /^(?:他|她|它|我|你|谁|众人|有人|大家|没有人|不|只|听|传|据|突然|便|又|却|想|写)/u.test(name) || /[对向跟让被把也又才在知]/u.test(name)) {
    return '说话人未知';
  }
  return `${name}（据原文推断，待核）`;
}

function screenplay(line) {
  const result = [];
  function narrative(value) {
    const text = value.trim();
    if (!text) return;
    const kind = /心想|暗想|心里|内心|想起|觉得|意识到|记得/u.test(text)
      ? '心理／叙述·表现方式待定' : '动作／叙述';
    result.push(`【${kind}】${text}`);
  }
  let pos = 0;
  for (const match of line.matchAll(/“[^“”]+”|「[^「」]+」|『[^『』]+』|"[^"\n]+"/gu)) {
    const before = line.slice(pos, match.index);
    narrative(before);
    pos = match.index + match[0].length;
    if (/(?:心想|暗想|默念|写着|写道|印着|标着|所谓|名为|叫作)[：:，,]?\s*$/u.test(before)) {
      result.push(`【引文／心声·非明确对白】${match[0]}`);
    } else {
      const speaker = attribution(before, line.slice(pos, pos + 16));
      result.push(`【${speaker === '说话人未知' ? '疑似对白' : '对白'}】${speaker}：${match[0]}`);
    }
  }
  narrative(line.slice(pos));
  return result.join('\n');
}

export function adaptChapter(chapter, index = 0) {
  const blocks = [];
  let scene = 0;
  let gap = false;
  for (const raw of chapter.text.split(/\r\n?|\n/u)) {
    if (!raw.trim()) {
      gap = true;
      continue;
    }
    for (const source of chunks(raw, BLOCK_LIMIT)) {
      const line = source.trim();
      if (!line) continue;
      if (divider.test(line)) {
        blocks.push({ source, script: '【原文分隔】' + line });
        gap = true;
        continue;
      }
      const cue = transition.exec(line)?.[1];
      let script = '';
      if (!scene || gap || cue) {
        scene++;
        const clue = cue ? `原文提示：${cue}` : '时间待核';
        script = `### 场 ${index + 1}-${scene}（分场推断）｜${clue}｜地点、内外景待核\n\n`;
      }
      gap = false;
      blocks.push({ source, script: script + screenplay(line) });
    }
  }
  const markdown = [
    `## ${index + 1}. ${chapter.title} · 剧本粗稿`,
    '> 离线规则整理，非 AI 创作。分场与说话人仅供核对；未标明的场景信息、引语性质及心理描写的呈现方式待人工确认。',
    ...blocks.map(block => block.script.replaceAll('\n【', '  \n【')),
  ].join('\n\n');
  return { markdown, blocks };
}
