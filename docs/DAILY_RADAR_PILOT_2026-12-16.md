# AI 日报：把雷达用于选题，不把聚合站当作事实来源

2026-12-16，基线 77787e0bc；FAQ 独立提交 c783d738f。只改 AI 日报主刊的可选选题；不升级独立站、不复制时间轴、不增加栏目或定时、不重发今天的好稿。

## 决定前先验证

假设：我们已经有这些资讯，只需把好新闻排到前面。如果绝大多数原文不在日报的写稿输入，单纯重排就无效。

- [原站](https://news.learnprompt.pro/) → [精选快照](https://news.learnprompt.pro/data/daily-brief.json) 北京时间 04:22，20 条；[自己的雷达](https://radar.aivora.cn/data/latest-24h.json) 10:40，494 条，刷新标识 schedule 49703474836。观测时差 6 小时 17 分，窗口并不一致。按主机、路径去追踪参数、末尾斜线、www 和 GitHub Blog 别名后，20 条在自有站命中 17 条，其中 4 条没有原始发布时间，7 条标为 official_ai。自己的 daily-brief.json 返回 404。自己的索引已有不少好线索，但没有逐条摘要；样本将 LLM 翻译成了“法学硕士”。不能直接搬标题。
- 当天只读缓存为 50 条 news、15 个 project，paper 和 socialMedia 为空（news 中仍有社媒 URL）。按同一键只命中 1 条。12.16 定稿原始链接逐字命中 0 条，但 Lyria 4 由 X 账号报道，说明 URL 不重合不等于事件缺失。Skydive 在 TOP 4、9 和社媒均有延伸，题材集中。已有缓存是筛完之后的截面，无法证明是上游没抓、被筛掉、还是早于后来刷新。
- 最早可见缺口：自有雷达与写稿不是同一池。src/dataFetchers.js:76 按有图与时间预排再做来源分散和数量截断；src/handlers/scheduled.js:1320 复用四类缓存，去往期、处理 GitHub、组 prompt、核实讨论源。src/dailyPromptSelection.js:722 默认最多 24 条，新闻目标 14，社媒、项目、论文另选，同一出版者和实体受限。选题里已经没有的原文，放宽模型要求只会增加猜测。
- [12.16 日报](https://news.aivora.cn/2026-12/2026-12-16/)面向工具用户、开发者和尝鲜者。衡量的是一手、可验证、具体能用的新能力是否进入候选，并人工看成稿是否值得点；不把热度、媒体声量、命中数当点击率。

## 对方做对了什么

[原仓](https://github.com/LearnPrompt/ai-news-radar) 的 [采集与评分源码](https://github.com/LearnPrompt/ai-news-radar/blob/92d16aee2332595e63b5dcbdbfa57f8346cd7afe/scripts/update_news.py#L6806)、[筛选](https://github.com/LearnPrompt/ai-news-radar/blob/92d16aee2332595e63b5dcbdbfa57f8346cd7afe/scripts/update_news.py#L7053)、[使用说明](https://github.com/LearnPrompt/ai-news-radar/blob/master/README.md)：

1. 官方更新、媒体、社区和聚合站分层；原文 URL、标题相似和故事合并先收敛转发。0.4 标题 token Jaccard 是精选阶段一项近似判断，不是跨语言事件识别的充分条件。
2. 重要度考虑编辑价值 30%、信源 22%、AI 相关性 20%、新鲜度 18%、重复热度 10%。来源数至少 2 或分数至少 0.72 才进精选池；每选同源再罚 0.03，贪心选最多 20 条。今天每条 source_count 都是 1，热度分都是 0，19 条归 Official AI Updates。并非“多方证实”，也不代表这个组的每位作者都代表厂商。
3. 默认精选与全量、热点、分类、项目、TOP3 不同视角和原文入口，读者先判断是否点开。精选文件不是整页热点；推荐理由、锐评可能由模型生成。日报借鉴“读者能做什么”，不搬界面和锐评。MIT 是[代码许可](https://github.com/LearnPrompt/ai-news-radar/blob/master/LICENSE)，不等于转载外部图文的授权。
4. [Copilot 云会话](https://blog.github.com/changelog/2026-12-15-github-copilot-computer-use-available-on-linux-and-in-the-cloud-select-an-option/)可讲免本地搭环境的测试流程；[Flow](https://blog.google/innovation-and-ai/models-and-research/google-labs/google-flow-agent-preview/)要保留实验预览与 Ultra 边界；[OpenAI 观点文](https://openai.com/index/the-judgement-bubble/)不能仅凭域名挤掉真实发布。用有动作和对象的原文短语作链接。

## 路径取舍

|路线|价值|问题与决定|
|---|---|---|
|只改提示词或者给已有新闻加分|最便宜|以同一批 20 条比较，最多覆盖 1 个精确 URL，不能补缺|
|直接搬上游 20 条|覆盖大|摘要、时间、评论、重复和外站不可用风险，拒绝|
|直接接自有 494 条|自控程度较好|缺日期、正文与翻译偏差，不能把 first_seen 当发布时间|
|升级自有 fork，重跑翻译与三种点评|适合雷达独立迭代|增加费用、流水线和发布风险，不属于本次日报改动|
|用精选索引与固定一手 RSS 求交集|可验证、易关停|首选。限制三个发布者，每个最多一条，保留原文，拒绝弱信号|
|全量官方 RSS 混采|能避开第三方停更|无编辑筛选，容易让同一产品多条小改动刷屏；留作对照，不作为失败替补|

## 先做最小试点

1. 仅当当日主刊经过已有缓存写入之后、原文核验之前，读一次公开精选索引。先检查结构、24h 窗口、生成时间、计数与重复；不信任远端的标题、摘要、模型点评、分值或抓取地址。过期、错日期和不可用直接走旧流程。
2. 首批对接 GitHub Changelog、Google AI Blog、OpenAI News。分别固定 HTTPS 来源、不跟随重定向，原文地址必须同域同路径，发布时间以官方 RSS 为准，严格不超过 48h。当天四个能成功解析的 RSS 可对上 12 条，其中 GitHub AI & ML 与 Changelog 属同一出版者，只接后者。DeepMind 本机遇到压缩响应，Hugging Face 超时且包含社区内容，暂不进入试点。
3. 只使用官方标题、摘要、时间、链接。保留安全的官方正文插图信息，过滤订阅尾注和重复标题。优先产品变更、实际案例、工具可执行性；不因跨平台转载加热度。对已存在 URL、同题和前几日内容去重，不抢同一来源/实体的固定席位。先测现有排序，无需额外加权就不改。模型仍由原流程撰稿，禁止将雷达的点评当事实。
4. 最多新增 1+3 个 GET，固定大小和总时限，失败分离，调试只记数量与原因。不开新的模型步骤，不给商城、普通 RSS、商机/账号商机、历史补刊和共享 KV 增加输入。新闻窗口、TOP10、8192、排程和主题不变。
5. 危险反例：旧快照、伪造 URL、协议与端口、未来日期、错误 XML、无摘要、坏源拖慢、标题同义转发、旧项目与同日重复、选中却无原始材料。先跑针对性和全量；同一缓存做“只重排 / 加一手证据”比较，记录实际进提示词的项目。核查 FAQ 轮换、正文、图文、趣闻与真实生成。若没有获准费用或真实生成受阻，不得用拼接稿冒充通过。
6. 验收与回滚：先看完整预览并逐条核对链接和事件，再在既有发布权限与版本核对下发布。部署须独立确认生产的 Worker 版本、配置、触发器和读者页面。未上线时回退只需排除后续雷达提交，保留 FAQ；上线异常则恢复前一个可信 Worker 包、检查定时器，不倒退数据仓库或重发整刊。
