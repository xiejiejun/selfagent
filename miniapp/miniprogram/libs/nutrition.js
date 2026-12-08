// 营养基准库：食物名归一化 + 每 100g 宏量营养 + 份量锚点换算。
// 1.0.99 起定位是「校验基准 + 常见食物缓存」：模型一次给出克数与宏量，
// 这里提供同名同值的基准值（偏差 >40% 以库为准），库里没有的食物走模型 + 自动缓存。
// 宏量自洽：kcal ≈ 蛋白×4 + 脂肪×9 + 碳水×4（四舍五入）。

// 食物类别，锚点换算表按类别给不同克数
const CAT = {
  staple: '主食',   // 米面薯豆
  protein: '蛋白',  // 肉蛋豆制品
  veg: '蔬菜',
  fruit: '水果',
  dairy: '奶制品',
  drink: '饮料',
  snack: '零食',
  fat: '油脂坚果',
  cond: '调料佐料',
  dish: '成品菜'   // 混合菜：克数按「一碗/一碟」近似，不细分
};

// [归一化名, 类别, 蛋白质g, 脂肪g, 碳水g]  每 100g 可食部（成品按常见熟重）
// kcal 由宏量计算，不单独存
const DB = [
  // —— 主食 ——
  ['米饭', 'staple', 2.6, 0.3, 25.9],
  ['粥', 'staple', 1.1, 0.3, 9.9],
  ['白粥', 'staple', 1.1, 0.3, 9.9],
  ['面条', 'staple', 4.5, 0.7, 27.0],
  ['米线', 'staple', 3.6, 0.4, 28.0],
  ['米粉', 'staple', 3.6, 0.4, 28.0],
  ['馒头', 'staple', 7.0, 1.1, 47.0],
  ['花卷', 'staple', 6.8, 1.5, 45.0],
  ['包子', 'staple', 8.0, 6.0, 28.0],
  ['水饺', 'staple', 9.0, 7.0, 28.0],
  ['馄饨', 'staple', 8.0, 6.0, 25.0],
  ['油条', 'staple', 6.9, 17.6, 51.0],
  ['全麦面包', 'staple', 9.0, 2.5, 45.0],
  ['吐司', 'staple', 8.0, 3.5, 50.0],
  ['面包', 'staple', 8.0, 3.5, 50.0],
  ['燕麦', 'staple', 2.5, 1.5, 12.0],
  ['燕麦片', 'staple', 15.0, 7.0, 66.0],
  ['玉米', 'staple', 3.4, 1.2, 22.0],
  ['红薯', 'staple', 1.4, 0.2, 25.0],
  ['地瓜', 'staple', 1.4, 0.2, 25.0],
  ['紫薯', 'staple', 1.5, 0.2, 22.0],
  ['土豆', 'staple', 2.0, 0.2, 17.0],
  ['山药', 'staple', 1.9, 0.2, 12.0],
  ['芋头', 'staple', 2.2, 0.2, 18.0],
  ['南瓜', 'staple', 1.0, 0.1, 5.0],
  ['炒饭', 'staple', 5.0, 8.0, 40.0],
  ['炒面', 'staple', 5.0, 8.0, 38.0],
  ['意大利面', 'staple', 5.0, 1.0, 31.0],
  ['年糕', 'staple', 3.0, 0.5, 34.0],
  ['粽子', 'staple', 5.0, 3.0, 33.0],
  ['烧麦', 'staple', 7.0, 6.0, 28.0],
  ['肠粉', 'staple', 3.0, 1.5, 23.0],

  // —— 蛋白（肉蛋豆，成品/熟重） ——
  ['鸡胸肉', 'protein', 24.0, 5.0, 0.5],
  ['鸡腿', 'protein', 20.0, 10.0, 0.5],
  ['鸡翅', 'protein', 18.0, 15.0, 1.0],
  ['鸡块', 'protein', 15.0, 12.0, 10.0],
  ['牛肉', 'protein', 22.0, 10.0, 0.5],
  ['牛排', 'protein', 24.0, 12.0, 0.5],
  ['牛腱', 'protein', 24.0, 6.0, 0.5],
  ['猪肉', 'protein', 15.0, 25.0, 0.5],
  ['猪里脊', 'protein', 20.0, 6.0, 0.5],
  ['排骨', 'protein', 17.0, 20.0, 1.0],
  ['培根', 'protein', 13.0, 42.0, 1.0],
  ['火腿', 'protein', 14.0, 10.0, 3.0],
  ['羊肉', 'protein', 19.0, 14.0, 0.5],
  ['鸭肉', 'protein', 15.0, 20.0, 0.5],
  ['虾', 'protein', 18.0, 1.0, 1.0],
  ['虾仁', 'protein', 18.0, 1.0, 1.0],
  ['鱼', 'protein', 18.0, 4.0, 0.5],
  ['清蒸鱼', 'protein', 18.0, 4.0, 0.5],
  ['三文鱼', 'protein', 20.0, 13.0, 0.0],
  ['金枪鱼', 'protein', 24.0, 1.0, 0.0],
  ['鳕鱼', 'protein', 20.0, 1.0, 0.0],
  ['鱿鱼', 'protein', 17.0, 1.0, 1.0],
  ['贝类', 'protein', 13.0, 1.5, 3.0],
  ['鸡蛋', 'protein', 12.7, 9.0, 1.5],
  ['煎蛋', 'protein', 12.0, 14.0, 1.0],
  ['水煮蛋', 'protein', 12.7, 9.0, 1.5],
  ['蛋白', 'protein', 11.0, 0.2, 0.5],
  ['蛋黄', 'protein', 15.0, 28.0, 3.5],
  ['豆腐', 'protein', 8.0, 4.0, 2.0],
  ['嫩豆腐', 'protein', 6.0, 3.0, 2.0],
  ['豆干', 'protein', 15.0, 8.0, 4.0],
  ['腐竹', 'protein', 44.0, 21.0, 21.0],
  ['豆浆', 'protein', 3.0, 1.5, 1.5],
  ['毛豆', 'protein', 13.0, 5.0, 6.0],

  // —— 蔬菜菌菇 ——
  ['西兰花', 'veg', 4.1, 0.6, 4.3],
  ['花菜', 'veg', 2.1, 0.2, 4.2],
  ['青菜', 'veg', 1.7, 0.3, 2.0],
  ['白菜', 'veg', 1.5, 0.2, 2.4],
  ['菠菜', 'veg', 2.6, 0.3, 2.8],
  ['生菜', 'veg', 1.3, 0.3, 1.3],
  ['油麦菜', 'veg', 1.5, 0.3, 2.0],
  ['芹菜', 'veg', 0.8, 0.1, 3.9],
  ['黄瓜', 'veg', 0.8, 0.2, 2.9],
  ['番茄', 'veg', 0.9, 0.2, 3.5],
  ['西红柿', 'veg', 0.9, 0.2, 3.5],
  ['胡萝卜', 'veg', 1.0, 0.2, 8.1],
  ['白萝卜', 'veg', 0.9, 0.1, 5.0],
  ['洋葱', 'veg', 1.1, 0.2, 9.0],
  ['茄子', 'veg', 1.1, 0.2, 4.9],
  ['青椒', 'veg', 1.0, 0.2, 5.4],
  ['彩椒', 'veg', 1.0, 0.2, 5.4],
  ['冬瓜', 'veg', 0.4, 0.2, 2.6],
  ['丝瓜', 'veg', 1.0, 0.2, 3.6],
  ['苦瓜', 'veg', 1.0, 0.1, 3.5],
  ['豆角', 'veg', 2.5, 0.2, 6.7],
  ['四季豆', 'veg', 2.0, 0.3, 5.7],
  ['豌豆', 'veg', 7.2, 0.3, 12.0],
  ['芦笋', 'veg', 1.4, 0.1, 4.9],
  ['竹笋', 'veg', 2.6, 0.2, 3.6],
  ['莲藕', 'veg', 1.9, 0.2, 16.4],
  ['金针菇', 'veg', 2.4, 0.4, 6.0],
  ['香菇', 'veg', 2.2, 0.3, 5.2],
  ['平菇', 'veg', 1.9, 0.3, 4.6],
  ['杏鲍菇', 'veg', 1.3, 0.1, 8.3],
  ['口蘑', 'veg', 3.0, 0.3, 3.0],
  ['木耳', 'veg', 1.5, 0.2, 6.0],
  ['海带', 'veg', 1.2, 0.1, 2.1],
  ['紫菜', 'veg', 26.0, 1.1, 44.0],
  ['豆芽', 'veg', 2.1, 0.2, 4.0],
  ['包菜', 'veg', 1.5, 0.2, 4.6],
  ['卷心菜', 'veg', 1.5, 0.2, 4.6],
  ['茼蒿', 'veg', 1.9, 0.3, 3.9],
  ['韭菜', 'veg', 2.4, 0.4, 4.6],
  ['西葫芦', 'veg', 0.8, 0.2, 3.5],
  ['秋葵', 'veg', 2.0, 0.2, 6.6],

  // —— 水果 ——
  ['苹果', 'fruit', 0.2, 0.2, 13.5],
  ['香蕉', 'fruit', 1.4, 0.2, 22.0],
  ['橙子', 'fruit', 0.8, 0.2, 11.1],
  ['橘子', 'fruit', 0.8, 0.2, 11.1],
  ['柚子', 'fruit', 0.8, 0.2, 9.5],
  ['葡萄', 'fruit', 0.5, 0.2, 10.3],
  ['西瓜', 'fruit', 0.6, 0.1, 5.8],
  ['草莓', 'fruit', 1.0, 0.2, 7.1],
  ['蓝莓', 'fruit', 0.7, 0.3, 14.5],
  ['猕猴桃', 'fruit', 0.8, 0.6, 14.5],
  ['桃子', 'fruit', 0.9, 0.1, 12.2],
  ['梨', 'fruit', 0.4, 0.2, 13.3],
  ['芒果', 'fruit', 0.6, 0.2, 15.0],
  ['菠萝', 'fruit', 0.5, 0.1, 10.8],
  ['火龙果', 'fruit', 1.1, 0.2, 13.3],
  ['樱桃', 'fruit', 1.1, 0.2, 10.2],
  ['哈密瓜', 'fruit', 0.5, 0.1, 7.9],
  ['牛油果', 'fruit', 2.0, 15.0, 9.0],
  ['椰子', 'fruit', 3.3, 33.0, 15.0],
  ['荔枝', 'fruit', 0.9, 0.2, 16.6],
  ['龙眼', 'fruit', 1.2, 0.1, 16.2],
  ['石榴', 'fruit', 1.4, 0.2, 18.7],
  ['柿子', 'fruit', 0.4, 0.1, 18.5],

  // —— 奶制品 ——
  ['牛奶', 'dairy', 3.0, 3.2, 4.8],
  ['酸奶', 'dairy', 3.0, 2.7, 9.3],
  ['奶酪', 'dairy', 25.0, 33.0, 1.5],
  ['芝士', 'dairy', 25.0, 33.0, 1.5],
  ['拿铁', 'dairy', 2.0, 2.0, 5.0],
  ['卡布奇诺', 'dairy', 2.0, 2.0, 4.0],
  ['奶昔', 'dairy', 3.0, 3.0, 15.0],

  // —— 饮料 ——
  ['咖啡', 'drink', 0.1, 0.0, 0.5],
  ['美式咖啡', 'drink', 0.1, 0.0, 0.5],
  ['可乐', 'drink', 0.0, 0.0, 10.6],
  ['汽水', 'drink', 0.0, 0.0, 10.6],
  ['奶茶', 'drink', 1.0, 2.0, 11.0],
  ['果汁', 'drink', 0.3, 0.1, 11.0],
  ['啤酒', 'drink', 0.4, 0.0, 3.5],
  ['红酒', 'drink', 0.1, 0.0, 2.5],
  ['运动饮料', 'drink', 0.0, 0.0, 6.0],
  ['蛋白粉', 'drink', 80.0, 7.0, 7.0],

  // —— 零食 ——
  ['汉堡', 'snack', 13.0, 14.0, 26.0],
  ['薯条', 'snack', 4.0, 15.0, 40.0],
  ['薯片', 'snack', 6.0, 35.0, 50.0],
  ['饼干', 'snack', 8.0, 20.0, 65.0],
  ['蛋糕', 'snack', 6.0, 18.0, 50.0],
  ['巧克力', 'snack', 7.0, 30.0, 57.0],
  ['冰淇淋', 'snack', 4.0, 11.0, 24.0],
  ['甜甜圈', 'snack', 5.0, 22.0, 45.0],
  ['爆米花', 'snack', 9.0, 28.0, 50.0],
  ['坚果', 'fat', 20.0, 50.0, 16.0],
  ['花生', 'fat', 25.0, 44.0, 16.0],
  ['核桃', 'fat', 15.0, 65.0, 14.0],
  ['杏仁', 'fat', 21.0, 50.0, 19.0],

  // —— 成品菜（常见熟重近似） ——
  ['红烧肉', 'dish', 12.0, 40.0, 6.0],
  ['红烧鸡块', 'dish', 18.0, 12.0, 5.0],
  ['番茄炒蛋', 'dish', 7.0, 6.0, 4.0],
  ['麻婆豆腐', 'dish', 8.0, 8.0, 5.0],
  ['炒青菜', 'dish', 2.0, 4.0, 3.0],
  ['炒时蔬', 'dish', 2.0, 4.0, 3.0],
  ['清炒西兰花', 'dish', 3.0, 4.0, 4.0],
  ['宫保鸡丁', 'dish', 15.0, 12.0, 8.0],
  ['鱼香肉丝', 'dish', 10.0, 14.0, 9.0],
  ['回锅肉', 'dish', 11.0, 25.0, 4.0],
  ['糖醋排骨', 'dish', 13.0, 20.0, 15.0],
  ['水煮鱼', 'dish', 13.0, 16.0, 3.0],
  ['水煮牛肉', 'dish', 15.0, 16.0, 3.0],
  ['红烧鱼', 'dish', 16.0, 8.0, 3.0],
  ['清炒虾仁', 'dish', 16.0, 4.0, 2.0],
  ['沙拉', 'dish', 2.0, 3.0, 4.0],
  ['蔬菜沙拉', 'dish', 2.0, 3.0, 4.0],
  ['鸡肉沙拉', 'dish', 9.0, 4.0, 4.0],
  ['三明治', 'dish', 9.0, 6.0, 25.0],
  ['寿司', 'dish', 6.0, 1.5, 28.0],
  ['披萨', 'dish', 11.0, 10.0, 30.0],
  ['盖浇饭', 'dish', 6.0, 7.0, 26.0],
  ['蛋炒饭', 'dish', 5.0, 8.0, 40.0],
  ['麻辣烫', 'dish', 6.0, 8.0, 10.0],
  ['火锅', 'dish', 10.0, 15.0, 5.0],
  ['烤肉', 'dish', 20.0, 20.0, 2.0],
  ['炸鸡', 'dish', 18.0, 15.0, 15.0],
  ['煎饺', 'dish', 8.0, 9.0, 28.0],
  ['凉拌黄瓜', 'dish', 1.0, 2.0, 4.0],
  ['紫菜蛋花汤', 'dish', 3.0, 2.0, 2.0],
  ['番茄蛋汤', 'dish', 2.5, 2.0, 3.0],
  ['清汤', 'dish', 0.8, 1.0, 0.8],
  ['骨头汤', 'dish', 3.0, 5.0, 1.0],

  // —— 中式早餐 / 小吃 / 汤（2026-12 补，常见熟重近似） ——
  ['锅贴', 'dish', 9.0, 10.0, 26.0],
  ['酸辣汤', 'dish', 2.0, 1.0, 3.0],
  ['胡辣汤', 'dish', 2.5, 2.0, 5.0],
  ['豆腐脑', 'dish', 2.5, 2.0, 4.0],
  ['小笼包', 'dish', 8.0, 8.0, 22.0],
  ['灌汤包', 'dish', 8.0, 8.0, 23.0],
  ['生煎包', 'dish', 9.0, 11.0, 24.0],
  ['蒸饺', 'dish', 8.0, 7.0, 25.0],
  ['肉夹馍', 'dish', 12.0, 12.0, 33.0],
  ['煎饼果子', 'dish', 8.0, 10.0, 34.0],
  ['手抓饼', 'dish', 7.0, 15.0, 42.0],
  ['鸡蛋灌饼', 'dish', 8.0, 12.0, 33.0],
  ['烧饼', 'dish', 8.0, 8.0, 45.0],
  ['凉皮', 'dish', 4.0, 3.0, 22.0],
  ['小馄饨', 'dish', 7.0, 4.0, 18.0],
  ['皮蛋瘦肉粥', 'dish', 3.0, 1.5, 11.0],
  ['砂锅粥', 'dish', 3.0, 1.5, 10.0],
  ['葱油拌面', 'dish', 6.0, 8.0, 33.0],
  ['热干面', 'dish', 7.0, 9.0, 38.0],
  ['担担面', 'dish', 8.0, 10.0, 32.0],
  ['重庆小面', 'dish', 7.0, 8.0, 30.0],
  ['酸辣粉', 'dish', 4.0, 6.0, 26.0],
  ['螺蛳粉', 'dish', 6.0, 8.0, 30.0],
  ['兰州拉面', 'dish', 7.0, 4.0, 28.0],
  ['黄焖鸡米饭', 'dish', 9.0, 8.0, 22.0],
  ['煲仔饭', 'dish', 7.0, 7.0, 30.0],
  ['咖喱饭', 'dish', 6.0, 6.0, 26.0],
  ['卤肉饭', 'dish', 8.0, 10.0, 27.0],
  ['白切鸡', 'dish', 20.0, 12.0, 1.0],
  ['叉烧', 'dish', 20.0, 10.0, 10.0],
  ['烧鹅', 'dish', 19.0, 17.0, 1.0],
  ['烤肉串', 'dish', 18.0, 15.0, 3.0],
  ['炸串', 'dish', 14.0, 18.0, 20.0],
  ['麻辣香锅', 'dish', 10.0, 14.0, 8.0],
  ['冒菜', 'dish', 7.0, 10.0, 6.0],
  ['蛋挞', 'snack', 5.0, 20.0, 30.0],
  ['茶叶蛋', 'protein', 13.0, 10.0, 2.0],

  // —— 调料佐料（按一汤匙/一撮估，油类热量不能漏） ——
  ['香菜', 'cond', 2.0, 0.4, 6.2],
  ['葱花', 'cond', 1.0, 0.2, 6.0],
  ['蒜泥', 'cond', 4.0, 0.2, 20.0],
  ['辣椒油', 'cond', 0.5, 99.0, 0.5],
  ['红油辣子', 'cond', 3.0, 80.0, 8.0],
  ['辣椒酱', 'cond', 1.5, 2.0, 10.0],
  ['剁椒', 'cond', 1.5, 1.0, 8.0],
  ['芝麻', 'cond', 19.0, 46.0, 24.0],
  ['白芝麻', 'cond', 19.0, 46.0, 24.0],
  ['香油', 'cond', 0.0, 99.0, 0.0],
  ['酱油', 'cond', 5.0, 0.0, 6.0],
  ['生抽', 'cond', 5.0, 0.0, 6.0],
  ['醋', 'cond', 0.0, 0.0, 2.0],
  ['花生碎', 'cond', 25.0, 44.0, 16.0],
  ['芝麻酱', 'cond', 19.0, 53.0, 20.0],
  ['孜然', 'cond', 18.0, 26.0, 30.0],
  ['椒盐', 'cond', 2.0, 1.0, 10.0]
];

// 别名归一化：识别出的各种叫法 → DB 里的归一化名
const ALIAS = {
  '鸡胸': '鸡胸肉', '烤鸡胸': '鸡胸肉', '煎鸡胸': '鸡胸肉', '白切鸡胸': '鸡胸肉',
  '白米饭': '米饭', '大米饭': '米饭', '白饭': '米饭',
  '烤鸡腿': '鸡腿', '卤鸡腿': '鸡腿',
  '牛扒': '牛排', '西冷': '牛排', '菲力': '牛排',
  '瘦牛肉': '牛肉', '卤牛肉': '牛肉', '酱牛肉': '牛腱',
  '瘦肉': '猪里脊', '里脊': '猪里脊',
  '虾肉': '虾', '基围虾': '虾', '白灼虾': '虾',
  '鱼肉': '鱼', '清蒸鲈鱼': '清蒸鱼', '煎鱼': '鱼',
  '全麦吐司': '全麦面包', '全麦片': '燕麦片', '麦片': '燕麦片',
  '煮鸡蛋': '水煮蛋', '水煮鸡蛋': '水煮蛋', '荷包蛋': '煎蛋', '炒鸡蛋': '煎蛋',
  '白煮蛋': '水煮蛋', '油泼面': '面条', '素炒杂菜': '炒时蔬', '炒西葫芦': '西葫芦', '凉拌秋葵': '秋葵',
  '西红柿炒鸡蛋': '番茄炒蛋', '番茄鸡蛋': '番茄炒蛋',
  '青菜炒': '炒青菜', '时蔬': '炒时蔬',
  '牛肉面': '面条', '拉面': '面条', '汤面': '面条',
  '鸡胸沙拉': '鸡肉沙拉',
  '气泡水': '汽水', '苏打水': '汽水',
  '纯奶': '牛奶', '鲜奶': '牛奶', '脱脂牛奶': '牛奶',
  '原味酸奶': '酸奶', '希腊酸奶': '酸奶',
  '猕猴桃': '猕猴桃', '奇异果': '猕猴桃',
  '花生米': '花生', '核桃仁': '核桃', '巴旦木': '杏仁', '腰果': '坚果',
  '辣子': '红油辣子', '红油': '红油辣子', '辣椒面': '辣椒油', '干辣椒': '辣椒油',
  '芝麻粒': '白芝麻', '熟芝麻': '白芝麻', '葱花末': '葱花', '芫荽': '香菜',
  '煎锅贴': '锅贴', '锅贴子': '锅贴', '猪肉水饺': '水饺',
  '豆腐花': '豆腐脑', '豆花': '豆腐脑'
};

// 份量锚点：一掌心 / 一拳 / 一碗 / 一碟 / 一汤匙 / 一枚鸡蛋大小
// 每个锚点按食物类别给默认克数；portionType 决定查这张表
const ANCHOR = {
  hand:  { staple: 60,  protein: 100, veg: 40,  fruit: 80,  dairy: 120, drink: 0,   snack: 40,  fat: 25,  cond: 5,   dish: 80  },
  fist:  { staple: 150, protein: 120, veg: 80,  fruit: 100, dairy: 150, drink: 0,   snack: 60,  fat: 30,  cond: 10,  dish: 120 },
  bowl:  { staple: 200, protein: 200, veg: 150, fruit: 150, dairy: 250, drink: 250, snack: 120, fat: 0,   cond: 20,  dish: 200 },
  plate: { staple: 150, protein: 150, veg: 100, fruit: 150, dairy: 0,   drink: 0,   snack: 100, fat: 0,   cond: 15,  dish: 150 },
  spoon: { staple: 0,   protein: 0,   veg: 0,   fruit: 0,   dairy: 15,  drink: 0,   snack: 10,  fat: 10,  cond: 10,  dish: 15  },
  egg:   { staple: 50,  protein: 50,  veg: 50,  fruit: 50,  dairy: 50,  drink: 0,   snack: 50,  fat: 50,  cond: 5,   dish: 50  }
};

// 锚点的中文显示
const ANCHOR_CN = {
  hand: '一掌心', fist: '一拳', bowl: '一碗', plate: '一碟', spoon: '一汤匙', egg: '一枚鸡蛋大小'
};

function kcalOf(p, f, c) { return Math.round(p * 4 + f * 9 + c * 4); }

// 归一化：别名 → 标准名 → DB 条目
function byName(raw) {
  const n = String(raw || '').replace(/\s/g, '');
  if (!n) return null;
  let name = ALIAS[n] || n;
  // 先精确查，再最长前缀包含
  let hit = null;
  for (let i = 0; i < DB.length; i++) {
    const r = DB[i];
    if (r[0] === name) { hit = r; break; }
  }
  if (!hit) {
    let bestLen = 0;
    for (let i = 0; i < DB.length; i++) {
      const r = DB[i];
      if (name.indexOf(r[0]) === 0 && r[0].length > bestLen) { bestLen = r[0].length; hit = r; }
    }
  }
  if (!hit) {
    let bestLen = 0;
    for (let i = 0; i < DB.length; i++) {
      const r = DB[i];
      if (name.indexOf(r[0]) >= 0 && r[0].length > bestLen) { bestLen = r[0].length; hit = r; }
    }
  }
  if (!hit) return null;
  const p = hit[2], f = hit[3], c = hit[4];
  return { name: hit[0], cat: hit[1], catCN: CAT[hit[1]], p, f, c, kcal: kcalOf(p, f, c) };
}


// 计件克重：这类食物按「个/只/根/片」记，14 个锅贴按锚点只有一个鸡蛋大小，差太多
const COUNT = {
  锅贴: 25, 煎饺: 22, 水饺: 20, 蒸饺: 22, 小笼包: 22, 灌汤包: 25, 生煎包: 28,
  包子: 90, 肉包: 95, 菜包: 90, 馒头: 100, 烧麦: 25,
  鸡蛋: 50, 水煮蛋: 50, 煎蛋: 55, 茶叶蛋: 50,
  汤圆: 12, 油条: 60, 春卷: 35, 鸡翅: 40, 鸡腿: 110,
  蛋挞: 55, 烧饼: 80, 面包片: 35, 吐司: 35, 全麦面包: 35,
  香蕉: 120, 苹果: 180, 橙子: 180, 玉米: 150, 粽子: 150, 月饼: 60,
  肉夹馍: 160, 煎饼果子: 200, 手抓饼: 120, 鸡蛋灌饼: 150
};

// 份量文本里的「14 个」直接按件数 × 单件克重；没有单件克重才退回锚点
function portionGrams(entry, portionText, portionType) {
  const s = String(portionText || '');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(个|只|枚|根|片|张|块)/);
  const unit = entry && COUNT[entry.name];
  if (m && unit) {
    const n = Number(m[1]);
    if (n > 0 && n <= 100) return Math.round(n * unit);
  }
  const t = String(portionType || '').toLowerCase();
  // 汤 / 粥 / 羹「一碗」按 300g：菜碟的 200g 当一碗会低估三分之一
  if (entry && /汤|粥|羹/.test(entry.name) && (t === 'bowl' || /碗/.test(s))) return 300;
  const map = ANCHOR[t] || ANCHOR.fist;
  return Math.max(1, Math.round(entry ? (map[entry.cat] || map.dish) : 100));
}

// 份量锚点 → 克数
function gramsOfPortion(entry, portionType) {
  const t = String(portionType || '').toLowerCase();
  const map = ANCHOR[t] || ANCHOR.fist;
  const g = entry ? (map[entry.cat] || map.dish) : 100;
  return Math.max(1, Math.round(g));
}

// 某食物 N 克 → 宏量 + kcal
function macroOf(entry, grams) {
  const g = Math.max(0, Number(grams) || 0);
  const k = g / 100;
  return {
    grams: Math.round(g),
    protein: Math.round(entry.p * k * 10) / 10,
    fat: Math.round(entry.f * k * 10) / 10,
    carbs: Math.round(entry.c * k * 10) / 10,
    kcal: Math.round(entry.kcal * k)
  };
}

// 食物名候选（供「换一个」手动搜库）
function searchNames(q) {
  const n = String(q || '').replace(/\s/g, '');
  if (!n) return [];
  return DB.filter(r => r[0].indexOf(n) >= 0 || n.indexOf(r[0]) >= 0).slice(0, 12).map(r => r[0]);
}


/* ---------------- 参数化层：类别 × 脂肪等级 × 烹饪 ---------------- */
// 菜名有限、食物无限。用「类别 + 脂肪等级 + 烹饪方式」当查表键，30 行覆盖长尾。
// 数值是每 100g 可食部的基准，烹饪系数整体乘上去（炸鸡 ×1.6 后蛋白 25.6 / 脂肪 28.8，
// 与常见炸鸡表一致），kcal 永远由 4P+9F+4C 现算，保证自洽。
const PARAM = {
  protein: { low: [22, 2, 1], mid: [20, 8, 1], high: [16, 18, 2] },
  staple:  { low: [2.5, 0.5, 18], mid: [3, 1, 26], high: [5, 6, 34] },
  veg:     { low: [2, 0.3, 4], mid: [2.5, 2.5, 5], high: [3, 7, 6] },
  fruit:   { low: [0.6, 0.2, 10], mid: [0.8, 0.4, 15], high: [1, 2, 20] },
  dairy:   { low: [3, 1, 5], mid: [3, 3, 5], high: [12, 20, 4] },
  fat:     { low: [10, 40, 12], mid: [20, 50, 16], high: [8, 60, 20] },
  snack:   { low: [5, 5, 25], mid: [6, 15, 45], high: [6, 25, 52] },
  dish:    { low: [7, 3, 7], mid: [9, 9, 10], high: [12, 18, 9] },
  drink:   { low: [0, 0, 3], mid: [1, 1, 8], high: [1.5, 3, 12] }
};

const COOK = { raw: 1, steam: 0.95, boil: 1, stirfry: 1.15, braise: 1.25, fried: 1.6, grill: 1.2, mix: 1.1 };
const COOK_CN = { raw: '生/凉拌', steam: '蒸', boil: '煮/汤', stirfry: '炒', braise: '红烧/卤', fried: '炸/煎', grill: '烤', mix: '烩' };

// 容器基准克重 × 占容器比例（比「一碟」这种 6 档锚点细得多）
const CONTAINER = { plate: 350, bowl: 350, box: 500, cup: 250, hand: 180, spoon: 15 };
const CONTAINER_CN = { plate: '餐盘', bowl: '碗', box: '打包盒', cup: '杯', hand: '手掌', spoon: '勺' };

// 名字 → 烹饪方式 / 脂肪等级（VLM 没给结构化字段时的兜底，老缓存也能用）
const COOK_WORD = [
  ['fried', /炸|油爆|酥|煎|锅贴|生煎|油条/],
  ['braise', /红烧|卤|焖|炖|煨|酱|扒/],
  ['stirfry', /炒|爆炒|干煸|炝/],
  ['steam', /蒸/],
  ['boil', /煮|白灼|汆|汤|粥|羹|涮|汆/],
  ['grill', /烤|烧|炙|焖炉/],
  ['raw', /生|凉拌|沙拉|刺身|拌/]
];

function cookOfName(name) {
  const s = String(name || '');
  for (let i = 0; i < COOK_WORD.length; i++) if (COOK_WORD[i][1].test(s)) return COOK_WORD[i][0];
  return 'mix';
}

const CAT_WORD = [
  ['protein', /肉|牛|猪|羊|鸡|鸭|鹅|鱼|虾|蟹|蛋|豆腐|排骨|肥肠|翅|腿|胸|腩|肋|舌|肚|血/],
  ['staple', /饭|面|粉|粥|馒头|饺|饼|面包|吐司|米线|意面|年糕|粽|油条|烧麦|肠粉|糯米/],
  ['veg', /菜|瓜|茄|椒|萝卜|菇|笋|菠菜|生菜|西兰花|芹|葱|韭|藕|豆芽|木耳|海带/],
  ['fruit', /果|莓|桃|梨|橙|蕉|葡萄|西瓜|芒果|柚|柠|荔枝|龙眼/],
  ['dairy', /奶|芝士|奶酪|拿铁|卡布/],
  ['fat', /油|坚果|花生|核桃|芝麻|杏仁|腰果|瓜子/],
  ['drink', /咖啡|茶|可乐|汽水|奶茶|果汁|啤酒|酒|豆浆|饮料/],
  ['snack', /饼干|蛋糕|薯片|巧克力|冰淇淋|蛋挞|甜筒|爆米花|糖/],
  ['dish', /汤|羹|沙拉|锅|煲|火锅|拌|卤|串/]
];

function catOfName(name) {
  const s = String(name || '');
  for (let i = 0; i < CAT_WORD.length; i++) if (CAT_WORD[i][1].test(s)) return CAT_WORD[i][0];
  return '';
}

function fatOfName(name) {
  const s = String(name || '');
  if (/五花|牛腩|肥肠|培根|奶酪|芝士|黄油|奶油|猪皮|肘子|筋头/.test(s)) return 'high';
  if (/清蒸|水煮|白灼|凉拌|生|脱脂|鸡胸|蛋白|虾|鱼肉|豆腐/.test(s)) return 'low';
  return '';
}

// 归一化类别名：VLM 可能给 chinese / English，统一到 9 类
const CAT_ALIAS = {
  meat: 'protein', egg: 'protein', fish: 'protein', bean: 'protein', tofu: 'protein',
  grain: 'staple', rice: 'staple', noodle: 'staple', bread: 'staple', potato: 'staple',
  vegetable: 'veg', green: 'veg', mushroom: 'veg',
  fruit: 'fruit', dairy: 'dairy', milk: 'dairy',
  oil: 'fat', nut: 'fat', nuts: 'fat',
  snack: 'snack', dessert: 'snack', soup: 'dish', dish: 'dish', mixed: 'dish', drink: 'drink'
};

/** 归类：优先用 VLM 给的 category/fatLevel/cookMethod，缺哪个补哪个 */
function classify(name, hints) {
  const h = hints || {};
  let category = CAT_ALIAS[String(h.category || '').toLowerCase()] || String(h.category || '').toLowerCase();
  if (!PARAM[category]) {
    // 名字里的实物词优先（「炸鸡」是蛋白不是「成品菜」），再退到库里的类别
    const w = catOfName(name);
    const e = byName(name);
    category = w || (e ? e.cat : 'dish');
  }
  let fatLevel = String(h.fatLevel || '').toLowerCase();
  if (!/^(low|mid|high)$/.test(fatLevel)) {
    fatLevel = fatOfName(name);
    if (!fatLevel) {
      const e = byName(name);
      const f = e ? e.f : 8;
      fatLevel = f <= 3 ? 'low' : (f <= 10 ? 'mid' : 'high');
    }
  }
  let cookMethod = String(h.cookMethod || '').toLowerCase();
  if (!COOK[cookMethod]) cookMethod = cookOfName(name);
  // 明确的「炸 / 蒸」再压一层：名字比模型猜测更稳
  const w = cookOfName(name);
  if (w === 'fried' && cookMethod !== 'fried') cookMethod = 'fried';
  if ((w === 'steam' || w === 'boil') && /蒸|煮|白灼|水煮/.test(String(name))) fatLevel = 'low';
  return { category, fatLevel, cookMethod };
}

/** 查参数表：返回每 100g 的 p/f/c/kcal */
function paramOf(category, fatLevel, cookMethod) {
  const c = PARAM[category] ? category : 'dish';
  const row = (PARAM[c] && PARAM[c][fatLevel]) || PARAM[c].mid;
  const cf = COOK[cookMethod] || 1;
  const p = Math.min(35, Math.round(row[0] * cf * 10) / 10);
  const f = Math.min(75, Math.round(row[1] * cf * 10) / 10);
  const cb = Math.min(85, Math.round(row[2] * cf * 10) / 10);
  return { category: c, fatLevel, cookMethod, cf, protein: p, fat: f, carbs: cb, kcal: kcalOf(p, f, cb) };
}

/** 容器比 → 克数；算不出就退回 0 让调用方用锚点 */
function containerGrams(container, ratio) {
  const base = CONTAINER[String(container || '').toLowerCase()] || 0;
  const r = Number(ratio);
  if (!(base > 0) || !(r > 0)) return 0;
  return Math.max(5, Math.min(2000, Math.round(base * Math.min(1.2, r))));
}

module.exports = {
  DB, ALIAS, CAT, ANCHOR, ANCHOR_CN, COUNT, PARAM, COOK, CONTAINER, COOK_CN, CONTAINER_CN,
  byName, kcalOf, gramsOfPortion, macroOf, searchNames, portionGrams,
  classify, paramOf, containerGrams, cookOfName, fatOfName
};
