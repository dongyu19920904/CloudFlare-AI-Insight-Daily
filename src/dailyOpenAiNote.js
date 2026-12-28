// Only quote scope that the source explicitly establishes. No inferred reset or entitlement.
export function usageNote(item) {
  const { handle, description, url } = item;
  const text = description.replace(/\s+/g, ' ').replace(/’/g, "'").trim();
  if (/\b(?:roll(?:s|ed|ing)?\b[^.!?]{0,100}\bback|rollback|revert(?:ed|ing)?|withdrawn|withdrew|cancel(?:l?ed)?|postponed|paused|temporarily disabled|no longer|correction|retracted)\b/i.test(text)) return;
  const log = handle === 'changelog';
  if (handle === 'newsroom') {
    if (!/^https:\/\/openai\.com\/index\/[\w-]+\/?$/.test(url)) return;
    const name = item.title.match(/^Introducing ((?:GPT-\d+(?:\.\d+)?|ChatGPT|Codex)(?: [\w.-]+){0,3})$/i)?.[1];
    if (!name || !description.toLowerCase().includes(name.toLowerCase())) return;
    const topic = new RegExp(name.replace(/\./g, '\\.').replace(/-/g, '[-‑‐ ]?'), 'i');
    return { rank: 2, topic, title: name + ' 发布，我现在就能用吗？',
      fact: '先看[OpenAI 对 ' + name + ' 的发布说明](' + url + ')。',
      action: '找和自己套餐对应的开放范围，再核对常用客户端。发布和你的账号开通是两回事。' };
  }
  const account = /^https:\/\/x\.com\/(\w+)\/status\/\d{18,20}$/.exec(url)?.[1];
  if (log ? !/^https:\/\/developers\.openai\.com\/codex\/changelog\/#codex-[\w-]+$/.test(url)
    : !['thsottiaux', 'OpenAI', 'OpenAIDevs'].includes(handle) || account !== handle) return;
  const speaker = log ? '官方更新日志' : handle === 'thsottiaux' ? 'Tibo' : '@' + handle;
  if (log) {
    const changes = text.split('### New features')[1]?.split('###')[0] || '';
    const step = changes.match(/- (?:Use|Choose|Select) \*\*([A-Za-z][\w -]{2,34})\*\*(?= |[.,])/);
    const app = item.title.match(/^(?:Codex app|ChatGPT for (?:iOS|Android|macOS|Windows))$/)?.[0];
    if (step && app) {
      const feature = step[1].trim();
      return { rank: 1, topic: new RegExp(feature, 'i'), title: app + ' 更新，在哪儿试？',
        fact: '[官方更新日志把 ' + feature + ' 列为新功能](' + url + ')。',
        action: '可以先在当前版本找这个选项。没看到时，核对更新日志对应的客户端和适用场景。' };
    }
  }
  if (/\b(?:might|maybe|not yet|could|rumou?r|giveaway|redeem|free month|if|never|won't|isn't|hasn't|haven't|no reset|last week|yesterday|correction)\b/i.test(text)) return;
  const weekly = text.match(/(?:^|[.!]\s+)(?:the )?([1-9]\d?)[x×] applies to (?:the )?weekly limit[,;.] (?:while )?(?:the )?(?:5h|5-hour) limit (?:remains|is|stays) unchanged (?:on|for) (Plus|Pro)(?:[.!]|$)/i);
  if (weekly) {
    const plan = /^plus$/i.test(weekly[2]) ? 'Plus' : 'Pro';
    return { rank: 2, topic: /周额度|每周限额|(?:五小时|5\s*(?:h|小时))(?:上限|额度)|weekly limit/i,
      title: plan + ' 的 ' + weekly[1] + ' 倍，五小时额度也跟着涨吗？',
      fact: '不涨。' + speaker + ' [解释了周额度和五小时窗口的区别](' + url + ')：' + weekly[1] + ' 倍指的是周额度，五小时上限不变。',
      action: '如果卡在短时上限，先看用量页的下次重置时间。' };
  }
  const reset = text.match(/(?:^|[.!]\s+)(?:we(?:'ve| have)? (?:just )?reset (?:the |all |your )?(codex|chatgpt) (?:usage |rate )?limits?|(codex|chatgpt) (?:usage |rate )?limits? (?:have been|were) reset)(?: for (plus|pro|team|business|enterprise)(?: (?:users|subscribers|plans))?)?(?: today| just now)?[.!]?(?:$|\s*$)/i);
  if (reset) {
    const name = (reset[1] || reset[2]).toLowerCase() === 'codex' ? 'Codex' : 'ChatGPT';
    const plan = reset[3] ? reset[3][0].toUpperCase() + reset[3].slice(1).toLowerCase() + ' ' : '';
    const otherPlans = ['plus', 'pro', 'business', 'team', 'enterprise'].filter(p => p !== reset[3]?.toLowerCase());
    const scope = plan ? '(?!\\s*(?:' + otherPlans.join('|') + ')\\b)' : '';
    return { rank: 3, reset: name + ' ' + plan + '额度重置', topic: new RegExp(name + scope + '.{0,35}(?:重置|limits? reset)|重置.{0,20}' + name + scope, 'i'),
      title: name + ' ' + plan + '额度重置，轮到你的账号了吗？',
      fact: speaker + '提到了[' + name + ' ' + plan + '额度重置](' + url + ')。',
      action: '先核对原帖适用的套餐，再看自己账号的剩余额度。不要把重置消息当成个人到账通知。' };
  }
  // Avoid inventing a release just because a changelog mentions the feature.
  const next = [
    ['usage dashboard|usage page', '用量页', '用量页|用量面板', '先看标的是哪个周期，别把短时上限当成整周用完。'],
    ['code review', '代码审查', '审查|审阅|review', '拿一处小改动试试，看它能不能指出漏掉的测试。'],
    ['voice input|voice dictation', '语音输入', '语音|听写', '打开常用客户端，看输入框旁有没有语音入口，再试一句短口述。'],
    ['desktop app', '桌面应用', '桌面', '先核对支持的系统和版本，别急着换套餐。'],
    ['mobile app', '手机应用', '手机|移动端', '先核对支持的系统和版本，手机和电脑不一定同步。'],
  ];
  for (const [english, feature, keywords, action] of next) {
    const match = text.match(new RegExp('(?:^|[.!] +)(?:we(?: have|\\x27ve)? )?(added|introducing|launching|released|rolling out) (?:a |the )?(?:new )?(?:(Codex|ChatGPT) )?(?:' + english + ')(?: for (Codex|ChatGPT))?(?:[.!]|$)', 'i'));
    // A second sentence can narrow eligibility or retract the original announcement.
    if (!match || match[0] !== text) continue;
    const product = match[2] || match[3] || (log && item.title.match(/\b(Codex|ChatGPT)\b/i)?.[1]);
    if (!product) continue;
    const name = /^codex$/i.test(product) ? 'Codex' : 'ChatGPT';
    const change = /^rolling/i.test(match[1]) ? '分批推送' : '发布说明';
    return { rank: 1, topic: new RegExp(name + '.{0,40}(?:' + keywords + ')', 'i'),
      title: name + ' 新增' + feature + '，先看哪里？',
      fact: '先看' + speaker + '的[' + name + ' ' + feature + change + '](' + url + ')。',
      action };
  }
}

export function withOpenAiNote(markdown, items, previous, validate) {
  const focus = /^## (?:.*今日焦点.*)$/m.exec(markdown);
  if (!focus || /^## .*OpenAI 使用提醒/m.test(markdown)) return markdown;
  const end = markdown.indexOf('\n## ', focus.index + focus[0].length);
  if (end < 0) return markdown;
  const notes = items.map(item => ({ item, note: usageNote(item) })).filter(row => row.note);
  notes.sort((a, b) => b.note.rank - a.note.rank ||
    Number(a.item.handle === 'thsottiaux') - Number(b.item.handle === 'thsottiaux') ||
    Date.parse(b.item.published_date) - Date.parse(a.item.published_date));
  for (const { item, note } of notes) {
    if (note.topic.test(markdown) || markdown.includes(item.url)) continue;
    const status = item.url.match(/\/status\/\d+$/)?.[0];
    if (status && markdown.includes(status)) continue;
    if (previous.some(old => old.url === item.url || (status && old.url?.endsWith(status)) || note.topic.test(old.title))) continue;
    const section = '## **OpenAI 使用提醒**\n\n**' + note.title + '** ' + note.fact + note.action;
    const candidate = markdown.slice(0, end).trimEnd() + '\n\n' + section + '\n\n' + markdown.slice(end + 1);
    if (validate(candidate).ok) return candidate;
  }
  return markdown;
}
