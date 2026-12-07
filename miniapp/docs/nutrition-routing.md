# 饮食营养分层路由（1.1.3）

一句话：先查品牌成品菜，再查本地食材表，查不到才让视觉模型出名字、让语言模型兜底估算。每一层都能单独关掉，关掉就回到旧逻辑。

## 1. 四层顺序

```
输入（文字 items 或 一张照片）
  ├─ 第 1 层 品牌成品菜 libs/data/brand-dishes.js      → 标签「品牌参考」 source=brand
  ├─ 第 2 层 本地食材表 libs/nutrition.js              → 标签「计算值」  source=local
  ├─ 第 3 层 视觉检出 cloudfunctions/visionDetect      → 只出名字，营养回第 1/2 层查
  └─ 第 4 层 LLM 兜底 libs/food.js estimateMessages    → 标签「估算」    source=llm
```

唯一入口是 `libs/nutrition-router.js` 的 `resolveItems(items, opts)`：文字走 `items`，拍照传 `opts.image`（本地压缩后的临时路径）。返回数组，错误信息挂在数组属性 `res.error` 上。

第 2 层命中后按克数算：`克数 / 100 × 每 100g 值`；没给克数就按份量锚点（一碗 ≈ 200g 米饭、一掌心 ≈ 100g 肉等，见 `nutrition.js` 的 `ANCHOR`）。第 4 层结果过三道校验（能量差 ≤ 15%、宏量总和 ≤ 克数、每 100g 热量 ≤ 900 kcal），不过就只留名字、丢弃数值。

**品牌项自己没公开宏量时不降级去猜**：直接只给热量，宏量留空，标「待确认」。例如瑞纳冰（巧克力）在库里 `carb: null`，展示为 380 kcal + 品牌参考，没有蛋白/脂肪/碳水行。

## 2. 三种标签

| 标签 | class | 含义 | 数据来源 |
| --- | --- | --- | --- |
| 品牌参考 | `.tag-brand` | 品牌方公开的营养表，一份/一杯的标称值 | `brand-dishes.js`，按 `servingG` 等比换算 |
| 计算值 | `.tag-local` | 本地食材表 × 用户给的克数/份量 | `nutrition.js` |
| 估算 | `.tag-estimate` | 前三层都没有，模型估的 | LLM，附「AI 估算，仅供参考」 |

三色只在 `app.wxss` 定义一次（`.tag` / `.tag-brand` / `.tag-local` / `.tag-estimate`）。缺宏量的行不显示 `P/F/C`，也不写 0。

## 3. 加菜品 / 加别名

菜品加在 `miniprogram/libs/data/brand-dishes.js` 的 `DISHES`：

```js
{
  brand: '麦当劳', name: '麦辣鸡腿堡', aliases: ['麦辣堡', '麦辣鸡腿'],
  serving: '1 个', servingG: 200,
  kcal: 570, protein: 26, fat: 31, carb: 46
}
```

三条纪律：

1. `kcal` 必须和 `4P + 9F + 4C` 对得上（误差 < 3%），否则统计页会出现「热量对不上宏量」。
2. 官方没公开的字段写 `null`，不要写 0。写 null 会走「只给热量」，写 0 就是编数据。
3. `servingG` 是这份标称值对应的克数，用户改克数时按它等比缩放。

别名两处：

- 菜品自己的 `aliases`（如「麦辣堡」→「麦辣鸡腿堡」）
- 通用别名表 `miniprogram/libs/alias.js` 的 `BRAND_ALIAS` / `FOOD_ALIAS`（如「生椰」→「生椰拿铁（大杯）」、「番茄炒蛋」的几种写法）

匹配顺序：归一化（去空格括号、简繁统一、小写）→ 精确 → 别名 → 包含。包含命中只有唯一候选才采用，多候选一律弹选择，不自动选。

## 4. 开关与回退

`miniprogram/libs/flags.js`，存 `selfagent_flags_v1`，默认全开：

| 开关 | 关掉之后 |
| --- | --- |
| `brandLib` | 不再查品牌库，全部落到本地表/估算 |
| `localLib` | 不查本地食材表 |
| `visionDetect` | 拍照回到旧流程（模型直接出营养），文字链路不受影响 |
| `llmFallback` | 前三层都没命中就只留名字，不出估算数值 |
| `needConfirm` | 歧义候选不再弹选择（会退到估算，标待确认） |
| `visionCache` | 同图不缓存，每次都调模型 |
| `visionQuota` | 不做每日 30 次限制（不建议关） |

改开关：

```js
// 开发者工具控制台 / 真机调试
const flags = require('./libs/flags');
flags.set('visionDetect', false);   // 只关拍照识别
flags.safeMode();                   // 一键回退：只留本地库
flags.setAll({ brandLib: false, llmFallback: false });
```

## 5. 云函数部署（一次性）

1. 开发者工具里右键 `cloudfunctions/visionDetect` → 上传并部署（云端安装依赖）。`config.json` 已设 20s 超时。
2. 云开发控制台 → 数据库，建两个集合：`vision_cache`、`vision_quota`，权限都设「仅创建者可读写」即可（云函数用管理员身份访问）。**不建也能跑**，代码对集合不存在做了 try/catch，只是缓存和限流不生效。
3. 环境变量（可选）：`visionDetect` 自己没配 `AI_BASE_URL/AI_API_KEY` 时，会自动改调已有的 `aiProxy` 云函数（它本来就配好了），所以**默认零配置即可跑**。想指定专门的视觉模型再在 `visionDetect` 上配 `AI_VISION_MODEL`（不配就用 `aiProxy` 的 `AI_MODEL`）。
4. 视觉不可用（模型不支持图片 / 超时 / 返回格式异常）时：前端自动退回 1.1.2 的整体估算，只把提示写成「这次没认出具体食材，已改用整体估算」，拍照不会变成死路；每日 30 次用完则不再偷偷换通道，直接提示「明天再来」。

成本与清理：图片识别完在客户端 `wx.cloud.deleteFile` 立刻删，云存储不会越堆越多；`vision_cache` 只存名字和置信度（几百字节），30 天过期字段 `exp` 已写入，需要时用定时触发器按 `exp < now` 清理。

## 6. 数据落库

食材只写 `meta.items[]`，新增字段：`source`（brand/local/vlm/llm）、`label`（品牌参考/计算值/估算）、`labelKey`、`needConfirm`、`macroOk`。**events 顶层结构没动，历史数据没迁移。**

老记录（没有宏量字段，或旧版把缺失写成了 0）在渲染时用本地表补算，只补显示、不回写；`source === 'brand' && macroOk === false` 的记录不补算，避免拿通用值冒充品牌值。

## 7. 验收自查

| 用例 | 期望 |
| --- | --- |
| 「米饭一碗 鸡胸肉 100g」 | 两行都有宏量，标签「计算值」，合计 ≈ 4P+9F+4C |
| 「麦辣鸡腿堡」 | 标签「品牌参考」，570 kcal，无 AI 提示 |
| 拍照一餐 ≥ 3 样 | 每样一行，低置信标「待确认」，可增删改克数 |
| 「牛腩炖土豆」 | 标签「估算」+ 底部「AI 估算，仅供参考」 |
| 老记录（无宏量） | 渲染补算，不报错，`store.getLogs()` 内容不变 |
| 关 `visionDetect` | 拍照回旧流程，文字仍走四层 |
| 断网 | 文字输入按本地表照算，拍照提示识别失败 |

## 8. 回滚

- 单层回退：`flags.set('<层>', false)`，立刻生效，不用发版。
- 整体回退：`flags.safeMode()`。
- 代码回退：`git revert <本次 commit>`，无数据迁移，回退后老记录照常渲染（新字段不影响旧代码读取）。
