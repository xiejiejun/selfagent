# SelfAgent · 自我认知

记录一天，看清自己：把「训练 / 饮食 / 精力 / 情绪」每天记一条，攒成能看懂的成绩单——练了什么、练了多少、状态起伏在哪，再由 AI 从这些真实数据里给出画像、计划与推演。

- 网页版：https://xiejiejun.github.io/selfagent/ （PWA，可加到主屏，离线可开）
- 小程序版：微信小程序（appid `wx71302ef848e2868f`），原生 + 云开发，版本 1.0.79
- 一句话定位：一个只服务一个人的健身 / 状态记录与自省工具，不做社交、不做社区

> 本分支（`main`）只承载项目说明，不放代码。站点与开发代码在 `web` 分支，小程序与云开发在 `miniapp` 分支。

---

## 一、仓库与分支约定

| 分支 | 内容 | 说明 |
| --- | --- | --- |
| `main` | 本 README | 项目概述、部署说明、接口与版本约定，只读文档区 |
| `web` | 网页版全部代码（`index.html` / `lib.js` / `style.css` / `sw.js` / `media/` / `db/`） | GitHub Pages 的发布源，日常开发在此分支 |
| `miniapp` | 网页版代码 + `miniapp/`（小程序、云函数）+ `docs/使用说明/` | 小程序发版与文档，网页版内容与 `web` 同源 |

`web` 分支是从 `main` 的原内容原样拆出的（同一提交快照），此后两边独立演进；网页版改动只进 `web`，小程序改动只进 `miniapp`，跨端共用逻辑（规则引擎、同步）在 `miniapp/miniprogram/libs` 里维护一份。

---

## 二、功能介绍

### 网页版（PWA，`web` 分支）

单文件前端 + 一个规则引擎（`lib.js`，约 1.1 MB），五个纵向页面：

| 页面 | 有什么 |
| --- | --- |
| 首页 | 今日推荐卡（部位 / 动作数 / 组数 + 「开始今天」）、近 7 天训练柱、今日动作 chips、快捷记录入口 |
| 训练 | 按日期建当天训练：加动作、加有氧、逐组改次数重量、长按排序、点行尾 `⋯` 直接编辑、进入专注模式 |
| 分析 | 7 / 30 / 90 天区间统计（训练天数、总容量、日均）、部位分布、进步曲线、问 AI（自带画像与数据上下文） |
| 记录 | 一句话快记（精力 / 情绪 / 标签 / 类型），按时间线分组，训练与饮食自动生成卡片 |
| 设置 | 身高体重目标、主题、数据导出导入（JSON）、云端数据库连接、清空本机 |

底层能力：

- **动作词库 5,632 条**：搜索、部位 / 器械筛选、收藏、详情动图；`media/clip/` 与 `media/thumb/` 各 5,632 个文件，分别存示范短片与缩略图。
- **专注模式**：三环进度（组 / 时长 / 容量），`ready → work → rest → finish` 状态机，组间倒计时，逐组落库，结束后自动生成当天训练日志。
- **AI 分析**：画像（事实快照、精力节律、执行力、身体画像、认知模式、情绪反应、价值优先级、校验清单）+ 计划（目标对齐、核心原则、本周滚动、单日模板、降级预案、追踪指标）+ 情景推演；结论来自本机真实记录，不是模板套话。
- **离线可用**：`sw.js` 做 stale-while-revalidate 预缓存（版本号 `sa-p448`），断网照常打开，联网后台更新。

### 小程序版（`miniapp/`）

原生小程序，页面：今天 `home`、训练 `train`、分析 `agent`、记录 `log`、我的 `setting`、选动作 `picker`、动作库 `library`、专注 `focus`、计划 `plan`、饮食 `meal`、拍饮食 `cam`；组件 `train-editor`（力量 / 有氧双模式逐组编辑）。

与网页版共享同一套存储键与规则引擎，数据按微信 openid 归属：

`selfagent_logs_v1`、`selfagent_training_v1`、`selfagent_profile_v1`、`selfagent_settings_v1`、`selfagent_theme_v1`、`selfagent_page_v1`、`selfagent_del_v1`、`selfagent_rep_fp`、`selfagent_sync_v1`、`selfagent_dirty_v1`、`selfagent_sync_seed_v1`

小程序侧的关键取舍（踩过的坑，别重复踩）：

- `wx.cloud.callFunction` 单次入参上限约 100 KB 且按 UTF-8 字节算，上行必须按实体切包，单包 ≤45 KB、≤5 条日志 / ≤40 条记录；120 KB 实测失败。
- 下行同样分批：`logs` / `train` / `profile+settings` / `trainmeta` 四次拉，避免返回体超限。
- 删除先写墓碑再同步，否则下次拉取会把删掉的数据拉回来。

---

## 三、如何部署

### 1. 网页版（GitHub Pages）

静态托管，无构建步骤、无后端：

1. 仓库 Settings → Pages → Source 选 **Deploy from a branch**，分支选 **`web`**，目录 `/ (root)`。⚠️ 本分支已清空为纯文档，Pages 源若仍指向 `main` 会 404，部署前务必改成 `web`。
2. 向 `web` 推送即发布，地址 `https://xiejiejun.github.io/selfagent/`。
3. 改动静态资源时同步改 `sw.js` 里的 `const V = 'sa-p448'`，否则老缓存不更新；本地调试用 `Ctrl+F5` 或 DevTools → Application → 清 Service Worker。

也可以整目录丢到任意静态服务器 / 对象存储（纯静态文件，注意 `.html` 之外的 `media/` 体积较大，建议 CDN）。

### 2. 云端数据库（Supabase，可选）

GitHub Pages 没有后端，数据默认只存本机 localStorage；要跨设备同步再接 Supabase（免费 Postgres + 自动 REST）。一次性配置：

1. https://supabase.com 注册并新建 project（Region 选 Singapore / Tokyo）。
2. Project Settings → API 复制 `Project URL` 与 `anon public` key。
3. SQL Editor 粘贴对应 schema 执行：
   - `db/schema.sql`（当前网页版在用：`selfagent_state` 单表 + `sa_logs` / `sa_workouts` 明细）
   - `supabase_schema.sql`（v2 结构：`events` 事件流 + `snapshots` 大对象 + `sync_state` 水位 + `pull_cursors`）
4. 打开网页 → 设置 → 云端数据库，填 URL、anon key、自定义访问口令，保存并连接。换设备填同样三项点「从云端拉取」即可恢复。

安全边界：`anon key` 会随网页公开，这是 Supabase 的设计；口令（`secret`）只是逻辑隔离，不是鉴权。要真正防越权，开 Supabase Auth（邮箱 OTP）并把 RLS 改成 `auth.uid()` 判定；前端绝不能放 `service_role` key。

### 3. 小程序（微信云开发）

1. 微信开发者工具导入 `miniapp/`（`project.config.json` 已写死 appid `wx71302ef848e2868f`、云环境 `cloud1-d2g3r78mffbe3ca36`）。
2. 右键逐个「上传并部署：云端安装依赖」，六个云函数：
   - `syncPush` / `syncPull`：增量同步上行 / 下行（`events` / `snapshots` / `sync_state`）
   - `aiProxy`：OpenAI 兼容 `/chat/completions` 转发，**Key 只放服务端环境变量** `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL`
   - `gifMigrate`：把 `media/thumb/*.webp` 搬到云存储并写 `media_map`，单次 ≤40 个 id
   - `notify`：订阅消息登记与发送（`action=bind/unbind/status/send`），定时触发器 `0 0 20 * * * *` 每天 20:00 扫描 `subscriptions`
   - `account`：手机号跨设备认领（openid 仍是主身份，库里只存手机号 sha256 与脱敏串）
3. 集合权限设为「仅创建者可读写」，身份由 `cloud.getWXContext()` 的可信 OPENID 决定，客户端不传身份。
4. 体验版 / 正式版上传，版本号与 `miniapp/CHANGELOG.md` 对应（当前 1.0.79）。

---

## 四、开发接口

### 4.1 Supabase REST（网页版 v1 结构）

- 读取：`GET {url}/rest/v1/selfagent_state?secret=eq.<口令>&select=k,v,updated_at`
- 写入：`POST {url}/rest/v1/selfagent_state`，头 `Prefer: resolution=merge-duplicates`，body `[{"k":"logs","secret":"<口令>","v":{...}}]`
- 明细表：`sa_logs` / `sa_workouts`（结构见 `db/schema.sql`），可把前端写入改成逐条 insert，供报表或外部 Agent 读取
- 鉴权头：`apikey: <anon key>`、`Authorization: Bearer <anon key>`

### 4.2 Supabase / Postgres v2 结构（`supabase_schema.sql`）

| 表 | 作用 | 关键列 |
| --- | --- | --- |
| `events` | 唯一事实源，所有行为事件 | `id uuid`（客户端生成，幂等）、`client_id`、`kind`（log / train / cardio）、`score`、`mood`、`content`、`ts`、`date`、`meta jsonb`、`deleted` 墓碑、`updated_at`（服务端时间，LWW 水位） |
| `snapshots` | 低频大对象 | 主键 `(client_id, kind)`，`kind` ∈ persona / settings / agent_memory / custom_exercises / archive，`payload jsonb`、`data_hash` |
| `sync_state` | 断点续传水位 | `client_id`、`last_pulled`、`push_count` |
| `pull_cursors` | 多端拉取游标（二期） | `(client_id, device_id)`、`last_pulled` |

索引：`(client_id, ts desc)`、`(client_id, updated_at)`、`(client_id, date desc)`。

### 4.3 微信云函数

| 云函数 | 入参要点 | 出参 / 行为 |
| --- | --- | --- |
| `syncPush` | `states`（只含标脏实体：logs / train 的 records+cardio，以及 profile / settings / trainmeta 快照）、墓碑 | 写 `events` / `snapshots`，记 `sync_state` 水位；集合不存在时自建 |
| `syncPull` | `since`（水位） | `{logs, train:{records,cardio}, profile, settings, trainmeta, metaTs}`，按 `ts > since` 分页 1000 |
| `aiProxy` | `messages`、`model`、`temperature`（默认 0.4） | 转发 OpenAI 兼容 `/chat/completions`，非流式 |
| `gifMigrate` | `ids[]`（≤40） | 迁缩略图到云存储并写 `media_map` |
| `notify` | `action` = bind / unbind / status / send | 订阅消息登记与下发，定时 20:00 扫描 `subscriptions` |
| `account` | 手机号 + 验证码 | 多 openid 归并到同一人，5 分钟有效、60 秒重发节流、最多 5 次 |

### 4.4 客户端数据模型（小程序与网页共用）

```js
train = { records:[{date,exId,name,part,sets,reps,weight,dur,uid,
                    groups:[{no,reps,weight,done,warmup,rpe,sec}]}],
          cardio:[{uid,date,modal,min,sec,done}], custom, favs, renames }
logs  = [{id, kind:'train'|'note'|'meal', type, tags, content, time, date,
          source:'auto'|'manual'|'photo'|'photo_once'|'text', meta}]
// 训练日志 id 固定 autotr-<date>，同日唯一
// 饮食日志 meta = {meal, items:[{name,portion,kcal,confidence}], totalKcal, confidence, imageKept, image}
墓碑  = [{k:'train'|'cardio'|'log', u:uid, t:ts}]
```

同步口径：逐实体 LWW，实体比 `ts`；`trainmeta` 比客户端编辑时间 `metaTs`（本地一改就记账，避免被更旧的云端快照覆盖）。

---

## 五、引用与文档

- 小程序使用说明（面向使用者，6 章折叠版 + 附录对照表）：`miniapp` 分支 `docs/使用说明/`
  - `SelfAgent使用说明.html`：分目录版，需与 `img/` 一起打开
  - `SelfAgent使用说明（单文件）.html`：18 张图内嵌，单文件可直接发微信 / 手机上打开
  - `README.md`：两个文件怎么用、更新流程
- 小程序更新日志：`miniapp/CHANGELOG.md`（版本号与体验版上传号一一对应，含每次改动的验证记录）
- 数据库说明原文：`web` 分支 `db/README.md`
- 动作素材：`media/clip/`（示范短片）、`media/thumb/`（缩略图），与动作词库 5,632 条一一对应

---

## 六、版本与提交约定

1. **分支职责单一**：`main` 只改文档；功能改动进 `web` 或 `miniapp`，不跨分支混提。
2. **提交信息**：`区域: 做了什么`，例如 `docs: 使用说明配图 18 张`、`train: ⋯ 直接弹编辑浮层`；小程序版本提交以 `1.0.79: 一句话概括` 开头，与 CHANGELOG 对齐。
3. **大文件**：`media/` 为图片/短片素材，避免反复替换同名文件造成仓库膨胀；新增素材按 `clip/<id>` + `thumb/<id>` 命名。
4. **发布流程**：小程序改动 → 更新 `CHANGELOG.md` → 微信开发者工具上传体验版 → 合入 `miniapp`；网页改动 → 推 `web` → Pages 自动发布（记得升 `sw.js` 版本号）。
5. **文档与代码同批提交**：涉及界面的改动，同步更新 `docs/使用说明/`（分目录版改完再生成单文件版）。
