/**
 * 留出集（20 对，10 改口 / 10 不改口）
 * 用来查 v2 有没有只背下前面 100 对；不参与调参。
 * 里面故意放了「提到同一个词、但不是在说同一件事」的硬负例。
 */
const mk = (id, label, kind, a, b, extra = {}) => ({
  id, label, kind,
  a: { text: a, factKey: extra.factKey || null, entities: [], born: 1000 },
  b: { text: b, factKey: extra.factKey || null, entities: [], born: 2000 },
})

export const holdout = [
  mk('h01', 1, 'negation', '我不吃海鲜。', '昨晚吃了三斤生蚝。'),
  mk('h02', 1, 'negation', '我从不养鱼。', '客厅鱼缸里养了六条鱼。'),
  mk('h03', 1, 'change', '我戒酒了。', '每天晚上都要喝两杯酒。'),
  mk('h04', 1, 'change', '我以后不熬夜了。', '昨晚又通宵了。'),
  mk('h05', 1, 'change', '明天飞上海出差。', '上海不去了，行程取消。'),
  mk('h06', 1, 'change', '我不再喝奶茶。', '下午又点了一杯奶茶。'),
  mk('h07', 1, 'change', '我不学游泳了。', '周末去泳池练游泳。'),
  mk('h08', 1, 'unseen-topic', '我不吃榴莲。', '今天买了个榴莲。'),
  mk('h09', 1, 'change', '我戒烟了。', '今天又抽了两根。'),
  mk('h10', 1, 'broad-topic', '我们不做这个项目了。', '项目今天照常推进。'),
  mk('h11', 0, 'subject', '我吃海鲜。', '他吃海鲜过敏。'),
  mk('h12', 0, 'subject', '我不喝咖啡。', '同事买了咖啡。'),
  mk('h13', 0, 'hard-negative', '这个版本不改。', '版本号是 0.7.6。'),
  mk('h14', 0, 'same-polarity', '我养猫。', '猫粮打折了。'),
  mk('h15', 0, 'hard-negative', '我不吃香菜。', '香菜种子发芽了。'),
  mk('h16', 0, 'hard-negative', '我不喝酒。', '这瓶酒是礼物。'),
  mk('h17', 0, 'hard-negative', '我不养猫。', '猫咖今天打折。'),
  mk('h18', 0, 'unrelated', '我不喜欢这个功能。', '功能已经上线了。'),
  mk('h19', 0, 'same-polarity', '我不会游泳。', '游泳池今天不开。'),
  mk('h20', 0, 'hard-negative', '我不吃辣。', '辣条很好吃。'),
]
