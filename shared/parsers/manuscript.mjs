import { parseCloudLink, redactPasscodeText } from './cloud-links.mjs'

// Parse text only. Never evaluate front matter or resolve embedded links.
export function normalizeText(text) {
    if (typeof text !== 'string' || text.length > 1_000_000) throw new TypeError('Invalid manuscript')
    return text.normalize('NFC').replace(/[\uFEFF\u200B]/g, '').replace(/\r\n?/g, '\n')
}

const labels = {
    caption: '发布文案|作品描述|发布描述|视频描述|发布正文|话题|话题标签|caption|hashtags',
    title: '标题|主题|口播标题|标题文案|选题|选题名|选题标题|视频标题|短视频标题|稿件标题|主标题|正标题|推荐标题|标题一|标题1|文章标题|发布标题|标题建议|title|name|subject',
    ip: '主讲|主讲人|主播|出镜|主角|口播人|讲述人|拍摄对象|适用ip|出镜人|出镜老师|人设|出镜ip|出镜人物|拍摄ip|ip|speaker|host|presenter|talent',
    account: '视频号|发布账号|投放账号|账号|渠道账号|account|channel',
    script: '脚本|脚本正文|脚本内容|口播词|逐字稿|逐字口播|口播逐字稿|口播文案|口播正文|口播稿|口播|口播内容|口播脚本|成稿|正文|正片|完整文案|完整逐字稿|完整口播|完整口播稿|完整口播脚本|文案|视频脚本|核心提纲|口播提纲|提纲|正文文案|script|body|narration|voiceover|transcript|content',
    hook: '资料|赠品|赠品名称|钩子|资料包|资料清单|引流钩子|钩子资料|引流|引流资料|资料名称|引流资料名称|引流物|资料名|礼品|福利|福利资料|引流赠品|赠品名|赠品手册|材料名|材料名称|手册名称|挂载资料|赠品pdf名称|pdf名称|hook|gift|material|leadmagnet',
    cue: '行动指引|领取条件|领取说明|领取方式|兑换方式|引导语|引导话术|承诺|资料承诺|口播承诺|结尾引导|行动号召|cta|cue',
    coverTitle: '封面|封面文案|封面大字|封面文字|封面标题|封面主标题|cover|covertitle|covertext',
    altTitle: '备选|备选标题|副标题|标题备选|标题2|标题二|标题b|alttitle|subtitle',
    pain: '痛点|核心痛点|客户痛点|用户痛点|目标人群|受众|人群|pain|audience',
    product: '产品|产品名称|切入产品|课程|课程名称|关联产品|product',
    ref: '参考母片编号|参考片号|参考编号|母片编号|参考案例编号|对标|参考|参考链接|原视频|原视频链接|素材链接|参考视频|对标视频|参考素材|参考案例|视频链接|来源链接|reference|ref',
    notes: '备注|补充说明|拍摄建议|拍摄要求|拍摄提示|剪辑建议|标签|发布时间|时长要求|注意事项|notes|note',
    driveUrl: '云盘|网盘|网盘链接|云盘链接|云盘原片|原片|原片链接|素材云盘|原片地址|素材地址|driveurl|rawurl',
    reviewUrl: '审片|审片链接|审片直链|审片地址|审片视频|reviewurl',
    duration: '时长|时长秒|秒数|时间|时间段|时间轴|时段|时间码|duration|time',
    visual: '镜头|镜头画面|画面|画面建议|画面描述|景别|运镜|动作|画面内容|拍摄画面|场景|拍法|visual|shot',
    speech: '台词|对白|字幕|旁白|旁白台词|台词字幕|口播台词|原声|配音|speech|dialogue',
    shot: '分镜|分镜头|分镜清单|分镜安排|分镜脚本|镜头表|分镜表|镜头清单|镜头脚本|镜头安排|拍摄分镜|画面脚本|分镜头脚本|shotlist|shots|storyboard',
    first: '开头|开场|开场白|开场钩子|开头钩子|前3秒|前三秒|前三秒钩子|开场3秒|亮产品|亮出产品|第一段|第一步|破题|引子',
    second: '讲需求|说需求|讲痛点|痛点共鸣|需求共鸣|第二段|第二步|讲故事|抛问题',
    third: '第三段|第三步|给方案|讲方案|解决方案|核心内容|干货|正文主体|案例|方法|方案',
    last: '第四段|第四步|下钩子|留钩子|钩子引导|结尾|结尾钩子|结尾行动|收尾|收口',
    fact: '事实卡|素材事实卡|事实核查|事实核查卡|竞品拆解|事实信息|来源|参考资料|复盘|核心观点|来源账号|风险标注|创作说明|背景资料',
    gift: '赠品pdf|赠品大纲|赠品pdf大纲|赠品手册大纲|pdf大纲|逐页大纲|赠品设计',
    idea: '想法|思路|灵感|创意|一句话想法|选题思路|idea',
    other: '基础信息|基本信息|元数据|信息|发布信息|内容信息|双版本口播逐字稿|稿件信息|平台|字段|其他|额外要求'
};
const lookup = new Map();
for (const [key, fields] of Object.entries(labels))for (const field of fields.split('|'))lookup.set(field, key);
const unquote = (s)=>s.trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)'|“([\s\S]*)”)$/, (_, a, b, c)=>a ?? b ?? c);
const trimStyle = (s)=>s.replace(/^\s*(?:>\s*)+/, '').replace(/^#{1,6}\s*/, '').replace(/\s+#+$/, '').replace(/^\s*[-*+]\s+/, '').replace(/\*\*|__|~~/g, '').replace(/\x60/g, '').replace(/^\s*[\p{Extended_Pictographic}\uFE0F]+\s*/u, '').trim();
function noNumber(s) {
    return s.replace(/^(?:第?[一二三四五六七八九十百零〇\d]+(?:段|节|步|部分|章)?[.、．)）:：/｜|\s-]+|[（(][一二三四五六七八九十\d]+[）)]|[①-⑳])\s*/, '');
}
function keyOf(s) {
    const k = noNumber(trimStyle(s)).toLowerCase().replace(/[（(][^()（）]{0,48}[）)]/g, '').replace(/[【】\[\]\s·_\/\-：:]/g, '');
    return lookup.get(k) || (/^(?:开场|开头|前)(?:黄金)?[3三]秒/.test(k) ? 'first' : /^第?[一二三四1234]段(亮产品|讲需求|给方案|下钩子)$/.test(k) ? lookup.get(k.slice(-3)) : undefined);
}
function pairOf(line) {
    const s = noNumber(trimStyle(line));
    let m = s.match(/^[【\[]([^【】\[\]]{1,40})[】\]]\s*[:：|｜\-]?\s*(.*)$/) || s.match(/^([^:：|｜]{1,40})[:：|｜]\s*(.*)$/);
    if (!m && /^(亮产品|讲需求|给方案|下钩子)\s+/.test(s)) m = s.match(/^(\S+)\s+(.*)$/);
    const k = keyOf(m ? m[1] : s);
    if (k) return {
        key: k,
        value: m ? m[2].trim() : ''
    };
}
const heading = (s)=>s.trim().match(/^(#{1,6})\s*(.+?)\s*$/);
const numPrefix = /^(?:第?\s*(?:\d+|[一二三四五六七八九十]+)\s*(?:条|篇|则|支|稿|个)(?:短视频|视频|文案|选题|稿件|口播稿)?|(?:选题|稿件|短视频|视频|脚本|口播稿?|文案)\s*(?:第\s*)?(?:[一二三四五六七八九十\d]+|[A-Z])(?:条|篇|号)?)(?:[】\]]|(?=$|[\s.、．:：｜|·—\-]))\s*(?:[.、．:：｜|·—\-]\s*)?/;
const version = (raw)=>{
    const basic = noNumber(trimStyle(raw)).replace(/^[【\[]/, '').replace(/^(?:口播(?:逐字稿|稿|文案)?|逐字稿|版本)\s*[一二三四五\dAB]?\s*[:：|｜·—\-]\s*/, '');
    const enclosed = basic.match(/^(?:口播(?:逐字稿|稿|文案)?|逐字稿|版本)\s*[（(【\[]([^）)】\]]+版)[）)】\]](.*)$/);
    const s = enclosed ? enclosed[1] + enclosed[2] : basic;
    const m = s.match(/^([\u4e00-\u9fffA-Za-z]{1,7})版(?:本)?(?:[】\]]|[（(][^）)]*[）)])?\s*(?:[：:·|｜—\-]\s*)?(.*)$/);
    if (!m || /双|排|出版|对照|精简|演示|正式|参考|最终|初稿|视频|口播|完整版|备选|成稿|通用|优化/.test(m[1])) return;
    if (!/总$|局$|师$|长$|姐$|哥$|石$|^IP|少年$/.test(m[1]) && !/口播|逐字/.test(m[2])) return;
    return {
        ip: m[1],
        title: m[2].replace(/^(?:口播逐字稿|口播稿|口播文案|口播脚本|逐字稿|口播)\s*[:：·|｜—\-]?\s*/, '').replace(/[（(][^()（）]*[）)]$/, '').trim()
    };
};
const cleanTitle = (x)=>unquote(trimStyle(x).replace(/^[【\[](?=第|稿件|视频|选题)/, '').replace(numPrefix, '').replace(/^\d{1,2}[.、．\s|｜·—\-]+\s*/, '').replace(/^【(.+)】$/, '$1').replace(/^(?:选题|稿件|视频)?标题\s*[:：]\s*/, ''));
const onlyRule = (s)=>/^(?:-{3,}|\*{3,}|_{3,}|\x60{3,}.*|~{3,}.*)$/.test(s.trim());
const isGift = (s)=>/^赠品\s*PDF|^赠品(?:手册)?大纲|^共(?:同|用|享)赠品/i.test(noNumber(trimStyle(s)));
const contents = (s)=>s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 $2').replace(/<br\s*\/?>/ig, '\n').trim();
function url(s) {
    return s.match(/https?:\/\/[^\s)）\]>，。]+/i)?.[0] || '';
}
const columns = (s)=>s.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((x)=>trimStyle(x).replace(/\\\|/g, '|'));
function readTable(lines, i) {
    if (!lines[i]?.includes('|') || !lines[i + 1]?.includes('|')) return;
    const headers = columns(lines[i]);
    if (headers.length < 2 || !columns(lines[i + 1]).every((x)=>/^:?-{2,}:?$/.test(x))) return;
    let end = i + 2;
    while(end < lines.length && lines[end].includes('|') && !heading(lines[end]))end++;
    return {
        keys: headers.map(keyOf),
        rows: lines.slice(i + 2, end).map(columns),
        end
    };
}
function frontmatter(lines) {
    const fields = [];
    const start = lines.findIndex((x)=>x.trim() && !/^\s*(?:\x60{3}|~{3})/.test(x));
    if (start < 0 || lines[start].trim() !== '---') return {
        fields,
        end: 0
    };
    const close = lines.findIndex((x, i)=>i > start && /^(---|\.\.\.)$/.test(x.trim()));
    if (close === -1) return {
        fields,
        end: 0
    };
    for(let i = start + 1; i < close; i++){
        const pair = pairOf(lines[i]);
        if (!pair) continue;
        let value = pair.value;
        if (/^[|>][-+]?/.test(value) || value === '') {
            const multiline = [];
            while(i + 1 < close && /^(?:\s|$)/.test(lines[i + 1]))multiline.push(lines[++i].trim());
            value = multiline.join(value.startsWith('>') ? ' ' : '\n').trim();
        }
        fields.push({
            key: pair.key,
            value: unquote(value)
        });
    }
    return {
        fields,
        end: fields.length ? close + 1 : 0
    };
}
function splitPoints(lines) {
    const serial = [], titles = [], variants = [], separators = [];
    const heads = new Map();
    for(let i = 0; i < lines.length; i++){
        const s = trimStyle(lines[i]), h = heading(lines[i]), p = pairOf(lines[i]);
        if (!s) continue;
        if (version(lines[i])) {
            variants.push(i);
            continue;
        }
        if (numPrefix.test(s.replace(/^[【\[]/, ''))) {
            serial.push(i);
            continue;
        }
        if (p?.key === 'title') {
            titles.push(i);
            continue;
        }
        if (/^---\s*$/.test(s) && i && lines[i + 1] && /^(?:title|标题|出镜人|ip)\s*[:：]/i.test(lines[i + 1])) separators.push(i);
        if (h && !p && !isGift(s) && !onlyRule(s) && !/^(?:事实卡|风险|第.段|镜头\s*\d+|画面\s*\d+|分镜\s*\d+|逐页|目录|导语|正文|赠品|[0-9]+秒|封面建议|口播稿|亮产品|讲需求|给方案|下钩子)/.test(noNumber(s))) {
            const depth = h[1].length;
            if (!heads.has(depth)) heads.set(depth, []);
            heads.get(depth).push(i);
        }
    }
    if (variants.length > 1) return variants;
    if (serial.length > 1) return serial;
    for (const depth of [
        1,
        2,
        3
    ]){
        const indexes = heads.get(depth) || [];
        if (indexes.length < 2) continue;
        const likely = indexes.filter((i, n)=>lines.slice(i + 1, indexes[n + 1]).some((x)=>[
                    'title',
                    'script',
                    'ip',
                    'first'
                ].includes(pairOf(x)?.key || '')));
        if (likely.length >= 2) return likely;
        if (depth === 1 || indexes.every((i)=>/^(\d+[.、．\s|｜·—\-]|[一二三四五六七八九十]+[、.])/.test(trimStyle(lines[i])))) return indexes;
    }
    if (titles.length > 1) return titles;
    if (separators.length) return [
        0,
        ...separators
    ];
    return [
        0
    ];
}
function decodeChunk(lines, file, headers, raw, defaultTitle, sharedGift) {
    const result = {
        title: '',
        caption: '',
        ip: '',
        script: '',
        hook: '',
        coverTitle: '',
        account: '',
        altTitle: '',
        pain: '',
        product: '',
        cue: '',
        ref: '',
        notes: '',
        driveUrl: '',
        reviewUrl: '',
        shots: [],
        rawMarkdown: redactPasscodeText(raw),
        importName: file
    };
    const plain = [], spoken = [], shotSpeech = [], ideas = [];
    let mode, headingTitle = '', inGift = false, shot;
    function append(k, value, joiner = ' ') {
        if (!result[k]) result[k] = value;
        else if (result[k] !== value) result[k] += joiner + value;
    }
    function add(key, rawValue) {
        const value = contents(rawValue);
        if (!value) return;
        if (key === 'script' || key === 'speech' || key === 'first' || key === 'second' || key === 'third' || key === 'last') {
            spoken.push(value);
            if (key === 'second' && !result.pain) result.pain = value;
            if (key === 'last' && !result.cue) result.cue = value;
        } else if (key === 'driveUrl' || key === 'reviewUrl') {
            if (url(rawValue)) result[key] = parseCloudLink(rawValue).cleanUrl;
        }
        else if (key === 'fact' || key === 'other' || key === 'duration' || key === 'visual') return;
        else if (key === 'shot') {
            result.shots.push({
                duration: '',
                visual: value,
                speech: ''
            });
        } else if (key === 'idea') ideas.push(value);
        else if (key === 'gift') {
            if (!result.hook) result.hook = value;
        } else if (key === 'title' && inGift) {
            result.hook = value;
        } else if (key === 'ref') {
            const code = value.match(/\b[a-z0-9]+(?:[-_][a-z0-9]+)+\b/i)?.[0];
            result.ref = url(rawValue) ? parseCloudLink(rawValue).cleanUrl : code || value;
        } else if (key === 'title' || key === 'ip' || key === 'account' || key === 'coverTitle') result[key] = unquote(value);
        else if (key === 'hook') {
            if (result.hook && value !== result.hook) {
                if (/(?:加微|领取|私信|留言|评论|扫码)/.test(result.hook) && !result.cue.includes(result.hook)) append('cue', result.hook, '\n');
                else if (/(?:加微|领取|私信|留言|评论|扫码)/.test(value)) {
                    append('cue', value, '\n');
                    return;
                }
            }
            result.hook = value;
        } else append(key, value, '\n');
    }
    for (const h of headers)add(h.key, h.value);
    for(let i = 0; i < lines.length; i++){
        const rawLine = lines[i], h = heading(rawLine), s = trimStyle(rawLine), pair = pairOf(rawLine);
        if (!s || onlyRule(rawLine)) continue;
        const table = readTable(lines, i);
        if (table) {
            const { keys, rows, end } = table;
            i = end - 1;
            for (const cells of rows){
                if (keys.includes('visual') || keys.includes('duration') || keys.includes('speech') && !keys.includes('title')) {
                    const get = (k)=>contents(cells[keys.indexOf(k)] || '');
                    const item = {
                        duration: get('duration'),
                        visual: get('visual') || get('shot'),
                        speech: get('speech') || get('script')
                    };
                    if (item.duration || item.visual || item.speech) result.shots.push(item);
                    if (item.speech) shotSpeech.push(item.speech);
                } else if (cells.length === 2 && keyOf(cells[0])) add(keyOf(cells[0]), cells[1]);
                else keys.forEach((key, n)=>{
                    if (key && cells[n]) add(key, cells[n]);
                });
            }
            continue;
        }
        const person = version(rawLine);
        if (person) {
            result.ip = person.ip;
            headingTitle = cleanTitle(person.title) || defaultTitle;
            mode = 'script';
            continue;
        }
        if (numPrefix.test(s.replace(/^[【\[]/, '')) && !pair) {
            headingTitle = cleanTitle(s);
            mode = undefined;
            continue;
        }
        if (isGift(s)) {
            inGift = true;
            mode = 'gift';
            const label = s.match(/《([^》]+)》/);
            if (label) result.hook = label[0];
            else if (pair?.value) add('gift', pair.value);
            continue;
        }
        const frame = s.match(/^(?:镜头|分镜)\s*([一二三四五六七八九十\d]+)\s*[:：.、|｜]?\s*(.*)$/);
        if (frame) {
            shot = {
                duration: '',
                visual: frame[2],
                speech: ''
            };
            result.shots.push(shot);
            mode = 'shot';
            continue;
        }
        if (pair) {
            const { key, value } = pair;
            if (key === 'gift') inGift = true;
            if (key === 'shot') shot = undefined;
            if ((key === 'speech' || key === 'script' || key === 'duration' || key === 'visual') && shot && value && !h) {
                if (key === 'speech' || key === 'script') {
                    shot.speech = value;
                    shotSpeech.push(value);
                } else shot[key] = value;
                continue;
            }
            if ([
                'script',
                'first',
                'last',
                'shot'
            ].includes(key)) inGift = false;
            if (key !== 'shot') shot = undefined;
            add(key, value);
            mode = value && !h && ![
                'shot',
                'fact',
                'first',
                'second',
                'third',
                'last',
                'script',
                'idea',
                'speech',
                'gift'
            ].includes(key) ? undefined : key;
            continue;
        }
        if (inGift) {
            if (!result.hook && s.includes('《')) result.hook = s.match(/《[^》]+》/)?.[0] || '';
            continue;
        }
        if (h) {
            if (!headingTitle && !result.title && !mode) headingTitle = cleanTitle(s);
            else if (mode === 'script' && !result.title && !headingTitle) headingTitle = cleanTitle(s);
            continue;
        }
        if (mode === 'shot') {
            const [duration, visual, ...words] = s.split(/\s*[|｜]\s*/);
            const speech = words.join(' ');
            if (visual) result.shots.push({
                duration,
                visual,
                speech
            });
            else result.shots.push({
                duration: '',
                visual: duration,
                speech: ''
            });
            if (speech) shotSpeech.push(speech);
        } else if (mode) {
            add(mode, s);
            if (![
                'fact',
                'idea',
                'other',
                'script',
                'first',
                'second',
                'third',
                'last',
                'speech',
                'notes'
            ].includes(mode)) mode = undefined;
        } else plain.push(contents(s));
    }
    const filename = file.replace(/\.(?:md|markdown|txt)$/i, '').trim();
    if (!result.title) result.title = headingTitle || defaultTitle;
    if (!result.title && plain.length > 1 && plain[0].length <= 72) result.title = plain.shift();
    if (!result.title && filename && !/^(粘贴|示例|未命名)/.test(filename)) result.title = filename;
    if (!result.title && plain.length === 1 && plain[0].length <= 60) result.title = plain.shift();
    if (!result.script) result.script = (spoken.length ? spoken : plain.length ? plain : ideas.length ? ideas : shotSpeech).join('\n\n').trim();
    if (!result.title && result.script) result.title = result.script.split(/[。！!？?\n]/)[0].slice(0, 44);
    if (!result.hook) result.hook = sharedGift;
    // Inline metadata may also occur in dialogue or horizontal tables.
    result.notes = redactPasscodeText(result.notes);
    const references = new Set(result.ref ? [result.ref] : []);
    function removeLabels(text) {
        return text.replace(/(?:参考案例编号|参考母片编号|参考片号|参考编号|母片编号|参考案例|参考母片|reference|\bref)\s*[:：]\s*([a-z0-9][a-z0-9_-]*)/ig, (_, id) => {
            references.add(id);
            result.ref ||= id;
            return '';
        });
    }
    result.script = removeLabels(result.script);
    for (const shot of result.shots) shot.speech = removeLabels(shot.speech);
    const clean = text => {
        for (const ref of references) text = text.replaceAll(new RegExp(RegExp.escape(ref), 'gi'), '');
        return text.replace(/\b[A-Z]{2,12}-(?:[A-Z]{2,12}|\d{6})-\d{2,6}\b/gi, '').trim();
    };
    result.script = clean(result.script);
    for (const shot of result.shots) shot.speech = clean(shot.speech);
    return result;
}
export function readManuscripts(source, file = '粘贴稿件', decorateVariants = true) {
    const raw = normalizeText(source);
    if (!raw.trim()) return [];
    const sep = '\n';
    const original = raw.split(sep), front = frontmatter(original);
    if (front.end) {
        const boundaries = [
            0
        ];
        for(let i = front.end; i < original.length - 2; i++){
            if (original[i].trim() !== '---' || !original[i + 1].match(/^(?:title|ip|speaker|标题|出镜人|出镜IP)\s*[:：]/i)) continue;
            const after = frontmatter(original.slice(i, i + 48));
            if (after.end && after.fields.some((pair)=>pair.key === 'title')) {
                boundaries.push(i);
                i += after.end - 1;
            }
        }
        if (boundaries.length > 1) return boundaries.flatMap((n, i)=>readManuscripts(original.slice(n, boundaries[i + 1]).join(sep), file, decorateVariants));
    }
    const lines = original.slice(front.end), starts = splitPoints(lines);
    if (starts.length === 1) {
        for(let i = 0; i < lines.length; i++){
            const tbl = readTable(lines, i);
            if (!tbl || !tbl.keys.includes('title') || tbl.rows.length < 2 || tbl.keys.includes('visual')) continue;
            const header = front.fields.concat(lines.slice(0, i).map(pairOf).filter((x)=>!!x && !!x.value && x.key !== 'title'));
            return tbl.rows.map((cells, n)=>{
                const fields = [
                    ...header
                ];
                tbl.keys.forEach((k, j)=>{
                    if (k && cells[j]) fields.push({
                        key: k,
                        value: cells[j]
                    });
                });
                const segment = [
                    ...original.slice(0, front.end + i + 2),
                    lines[i + 2 + n]
                ].join(sep);
                return decodeChunk([], file, fields, segment, '', '');
            });
        }
    }
    const prefix = lines.slice(0, starts[0]);
    const common = front.fields.concat(prefix.map(pairOf).filter((x)=>!!x && !!x.value && [
            'ip',
            'account',
            'product',
            'hook',
            'ref'
        ].includes(x.key)));
    if (starts.length > 1 && lines.some((line)=>pairOf(line)?.key === 'ref')) {
        for(let i = common.length - 1; i >= 0; i--)if (common[i].key === 'ref') common.splice(i, 1);
    }
    const mainTitle = prefix.find((x)=>heading(x) && !pairOf(x));
    const giftStart = lines.findIndex((x, i)=>i > starts[starts.length - 1] && isGift(x));
    let gift = '';
    if (giftStart >= 0 && starts.some((i)=>version(lines[i]))) {
        for (const row of lines.slice(giftStart)){
            const k = pairOf(row);
            if (k?.value && [
                'hook',
                'gift',
                'title'
            ].includes(k.key)) {
                gift = k.value;
                break;
            }
            const book = row.match(/《[^》]+》/);
            if (book) {
                gift = book[0];
                break;
            }
        }
    }
    const chunks = starts.map((start, i)=>{
        const end = starts[i + 1] ?? lines.length;
        const chunk = lines.slice(start, end);
        const segment = starts.length === 1 ? raw : original.slice(i === 0 ? 0 : front.end + start, front.end + end).join(sep);
        const headingField = pairOf(chunk[0] || '');
        const fallback = !decorateVariants && /^#\s+/.test(chunk[0] || '') && headingField?.key === 'title' && !headingField.value ? cleanTitle(chunk[0]) : '';
        const item = decodeChunk(chunk, file, common, segment, mainTitle ? cleanTitle(mainTitle) : fallback, gift);
        return item;
    });
    if (decorateVariants && chunks.length > 1) {
        const titleIPs = new Map();
        for (const m of chunks){
            if (!titleIPs.has(m.title)) titleIPs.set(m.title, new Set());
            titleIPs.get(m.title).add(m.ip);
        }
        for (const m of chunks)if (m.ip && (titleIPs.get(m.title)?.size || 0) > 1) m.title += ' · ' + m.ip + '版';
    }
    return chunks.filter((m)=>!!(m.title || m.script || m.shots.length));
}
export const parseMarkdown = readManuscripts;
export const duplicateKey = (text)=>text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
