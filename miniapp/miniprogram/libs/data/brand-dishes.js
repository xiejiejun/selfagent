// 第 1 层：连锁品牌成品菜静态库（离线内置，不联网、不起进程）。
//
// 数据口径：
// - kcal / protein / fat / carb 都是「一整个 serving」的数值，不是每 100g。
// - servingG 是这一份的参考可食重量（克），用于按克数缩放；没有实测克重时为估算值。
// - 数值来自品牌公开营养表与第三方整理的常见参考值，属于「参考量级」，不是逐 SKU 的
//   实时官方数据；品牌换配方/换规格后不会自动同步，需要人工按月核对（见 docs）。
// - 缺失的宏量写 null，绝不用 0 或猜测值填充。缺宏量的条目在第 1 层直接降级，
//   只有后续各层都查不到时，才用「仅热量」的形式兜底，并明确标注缺项。

const DISHES = [
  // ——————————————— 麦当劳 ———————————————
  { brand: '麦当劳', name: '巨无霸', aliases: ['bigmac', '巨无霸汉堡'], serving: '1 个', servingG: 215, kcal: 540, protein: 26, fat: 29, carb: 42 },
  { brand: '麦当劳', name: '麦辣鸡腿堡', aliases: ['麦辣鸡腿汉堡', '辣腿堡'], serving: '1 个', servingG: 200, kcal: 570, protein: 26, fat: 30, carb: 48 },
  { brand: '麦当劳', name: '板烧鸡腿堡', aliases: ['板烧鸡腿汉堡'], serving: '1 个', servingG: 195, kcal: 465, protein: 26, fat: 19, carb: 47 },
  { brand: '麦当劳', name: '麦香鱼', aliases: ['麦香鱼堡', 'filetofish'], serving: '1 个', servingG: 145, kcal: 340, protein: 14, fat: 16, carb: 34 },
  { brand: '麦当劳', name: '中薯条', aliases: ['薯条', '中薯'], serving: '1 份', servingG: 114, kcal: 335, protein: 4, fat: 16, carb: 43 },
  { brand: '麦当劳', name: '麦乐鸡（5块）', aliases: ['麦乐鸡', '鸡块'], serving: '5 块', servingG: 80, kcal: 230, protein: 13, fat: 14, carb: 13 },
  { brand: '麦当劳', name: '可口可乐（中杯）', aliases: ['可乐', '中可'], serving: '1 杯 400ml', servingG: 400, kcal: 200, protein: 0, fat: 0, carb: 50 },
  { brand: '麦当劳', name: '圆筒冰淇淋', aliases: ['圆筒', '甜筒'], serving: '1 个', servingG: 90, kcal: 150, protein: 3, fat: 5, carb: 23 },

  // ——————————————— 肯德基 ———————————————
  { brand: '肯德基', name: '吮指原味鸡（1块）', aliases: ['原味鸡', '吮指原味鸡'], serving: '1 块', servingG: 100, kcal: 315, protein: 23, fat: 21, carb: 8 },
  { brand: '肯德基', name: '香辣鸡腿堡', aliases: ['香辣堡'], serving: '1 个', servingG: 200, kcal: 500, protein: 22, fat: 25, carb: 47 },
  { brand: '肯德基', name: '新奥尔良烤鸡腿堡', aliases: ['奥尔良堡', '烤鸡腿堡'], serving: '1 个', servingG: 195, kcal: 430, protein: 24, fat: 15, carb: 50 },
  { brand: '肯德基', name: '劲脆鸡腿堡', aliases: ['劲脆堡'], serving: '1 个', servingG: 210, kcal: 560, protein: 23, fat: 30, carb: 50 },
  { brand: '肯德基', name: '黄金鸡块（5块）', aliases: ['黄金鸡块', '鸡块'], serving: '5 块', servingG: 85, kcal: 250, protein: 14, fat: 16, carb: 12 },
  { brand: '肯德基', name: '薯条（中）', aliases: ['中薯'], serving: '1 份', servingG: 115, kcal: 320, protein: 4, fat: 15, carb: 42 },
  { brand: '肯德基', name: '葡式蛋挞', aliases: ['蛋挞', '葡挞'], serving: '1 个', servingG: 60, kcal: 220, protein: 4, fat: 14, carb: 20 },
  { brand: '肯德基', name: '百事可乐（中杯）', aliases: ['百事', '百事可乐'], serving: '1 杯 400ml', servingG: 400, kcal: 200, protein: 0, fat: 0, carb: 50 },

  // ——————————————— 瑞幸 ———————————————
  { brand: '瑞幸', name: '生椰拿铁（大杯）', aliases: ['生椰拿铁', '生椰'], serving: '1 杯 473ml', servingG: 470, kcal: 260, protein: 6, fat: 12, carb: 32 },
  { brand: '瑞幸', name: '厚乳拿铁（大杯）', aliases: ['厚乳拿铁', '厚乳'], serving: '1 杯 473ml', servingG: 470, kcal: 295, protein: 9, fat: 14, carb: 33 },
  { brand: '瑞幸', name: '冰美式（大杯）', aliases: ['冰美式', '美式'], serving: '1 杯 473ml', servingG: 470, kcal: 12, protein: 0.5, fat: 0, carb: 2.5 },
  { brand: '瑞幸', name: '丝绒拿铁（大杯）', aliases: ['丝绒拿铁', '丝绒'], serving: '1 杯 473ml', servingG: 470, kcal: 280, protein: 8, fat: 13, carb: 32 },
  { brand: '瑞幸', name: '陨石拿铁（大杯）', aliases: ['陨石拿铁', '陨石'], serving: '1 杯 473ml', servingG: 470, kcal: 315, protein: 7, fat: 15, carb: 38 },
  { brand: '瑞幸', name: '抹茶拿铁（大杯）', aliases: ['抹茶拿铁'], serving: '1 杯 473ml', servingG: 470, kcal: 285, protein: 8, fat: 11, carb: 38 },
  // 这条故意保留 carb: null —— 用来验证「缺宏量不补 0、该条降级」的路径
  { brand: '瑞幸', name: '瑞纳冰（巧克力）', aliases: ['瑞纳冰'], serving: '1 杯 500ml', servingG: 500, kcal: 380, protein: 7, fat: 16, carb: null },

  // ——————————————— 星巴克 ———————————————
  { brand: '星巴克', name: '拿铁（中杯）', aliases: ['拿铁', '星巴克拿铁'], serving: '1 杯 355ml', servingG: 355, kcal: 190, protein: 10, fat: 9, carb: 17 },
  { brand: '星巴克', name: '美式（中杯）', aliases: ['美式', '本周咖啡'], serving: '1 杯 355ml', servingG: 355, kcal: 12, protein: 1, fat: 0, carb: 2 },
  { brand: '星巴克', name: '焦糖玛奇朵（中杯）', aliases: ['焦糖玛奇朵', '玛奇朵'], serving: '1 杯 355ml', servingG: 355, kcal: 240, protein: 9, fat: 8, carb: 33 },
  { brand: '星巴克', name: '摩卡（中杯）', aliases: ['摩卡'], serving: '1 杯 355ml', servingG: 355, kcal: 290, protein: 10, fat: 12, carb: 36 },
  { brand: '星巴克', name: '咖啡星冰乐（中杯）', aliases: ['星冰乐', '咖啡星冰乐'], serving: '1 杯 355ml', servingG: 355, kcal: 240, protein: 5, fat: 10, carb: 33 },
  { brand: '星巴克', name: '抹茶星冰乐（中杯）', aliases: ['抹茶星冰乐'], serving: '1 杯 355ml', servingG: 355, kcal: 265, protein: 6, fat: 9, carb: 40 },
  { brand: '星巴克', name: '可颂（牛角包）', aliases: ['可颂', '牛角包'], serving: '1 个', servingG: 90, kcal: 310, protein: 6, fat: 18, carb: 30 }
];

// 品牌名归一（用户可能写「麦当劳」「McDonald's」「金拱门」）
const BRAND_ALIAS = {
  '麦当劳': ['麦当劳', '金拱门', 'mcdonalds', "mcdonald's", 'mcd'],
  '肯德基': ['肯德基', 'kfc', '肯得基'],
  '瑞幸': ['瑞幸', 'luckin', '瑞幸咖啡'],
  '星巴克': ['星巴克', 'starbucks', '星爸爸']
};

module.exports = { DISHES, BRAND_ALIAS };
