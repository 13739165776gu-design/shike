import type { Exercise, MuscleGroup } from '../types';

export const MUSCLE_GROUPS: MuscleGroup[] = ['胸', '背', '腿', '肩', '手臂', '核心', '有氧'];

export const BUILTIN_EXERCISES: Exercise[] = [
  // 胸
  { id: 'ex-bench-bb', name: '平板杠铃卧推', aliases: ['卧推', '杠铃卧推', '平推'], muscle: '胸', equipment: '杠铃' },
  { id: 'ex-incline-db', name: '上斜哑铃卧推', aliases: ['上斜哑铃', '上斜推胸'], muscle: '胸', equipment: '哑铃' },
  { id: 'ex-incline-bb', name: '上斜杠铃卧推', aliases: ['上斜卧推'], muscle: '胸', equipment: '杠铃' },
  { id: 'ex-bench-db', name: '平板哑铃卧推', aliases: ['哑铃卧推'], muscle: '胸', equipment: '哑铃' },
  { id: 'ex-pec-deck', name: '蝴蝶机夹胸', aliases: ['夹胸', '器械夹胸'], muscle: '胸', equipment: '器械' },
  { id: 'ex-cable-fly', name: '龙门架绳索夹胸', aliases: ['绳索夹胸', '飞鸟'], muscle: '胸', equipment: '绳索' },
  { id: 'ex-chest-press', name: '坐姿器械推胸', aliases: ['器械推胸', '推胸机'], muscle: '胸', equipment: '器械' },
  { id: 'ex-dip-chest', name: '双杠臂屈伸', aliases: ['臂屈伸'], muscle: '胸', equipment: '自重', isBodyweight: true },
  { id: 'ex-pushup', name: '俯卧撑', aliases: ['标准俯卧撑'], muscle: '胸', equipment: '自重', isBodyweight: true },
  { id: 'ex-db-fly', name: '哑铃飞鸟', aliases: ['平板飞鸟'], muscle: '胸', equipment: '哑铃' },

  // 背
  { id: 'ex-pullup', name: '引体向上', aliases: ['正手引体', '引体'], muscle: '背', equipment: '自重', isBodyweight: true },
  { id: 'ex-lat-pulldown', name: '高位下拉', aliases: ['下拉', '宽握下拉'], muscle: '背', equipment: '绳索' },
  { id: 'ex-bb-row', name: '杠铃俯身划船', aliases: ['杠铃划船', '俯身划船', '划船'], muscle: '背', equipment: '杠铃' },
  { id: 'ex-seated-row', name: '坐姿绳索划船', aliases: ['坐姿划船', '窄握划船'], muscle: '背', equipment: '绳索' },
  { id: 'ex-db-row', name: '单臂哑铃划船', aliases: ['哑铃划船'], muscle: '背', equipment: '哑铃' },
  { id: 'ex-deadlift', name: '传统硬拉', aliases: ['硬拉', '杠铃硬拉'], muscle: '背', equipment: '杠铃' },
  { id: 'ex-tbar-row', name: 'T杆划船', aliases: ['器械划船'], muscle: '背', equipment: '器械' },
  { id: 'ex-straight-pulldown', name: '直臂下压', aliases: ['绳索直臂下压'], muscle: '背', equipment: '绳索' },
  { id: 'ex-assisted-pullup', name: '助力引体向上', aliases: ['助力引体'], muscle: '背', equipment: '器械' },
  { id: 'ex-back-ext', name: '山羊挺身', aliases: ['罗马椅挺身', '背屈伸'], muscle: '背', equipment: '自重', isBodyweight: true },

  // 腿
  { id: 'ex-squat-bb', name: '杠铃深蹲', aliases: ['深蹲', '颈后深蹲'], muscle: '腿', equipment: '杠铃' },
  { id: 'ex-leg-press', name: '倒蹬腿举', aliases: ['腿举', '倒蹬', '哈克'], muscle: '腿', equipment: '器械' },
  { id: 'ex-rdl-bb', name: '罗马尼亚硬拉', aliases: ['直腿硬拉', 'RDL'], muscle: '腿', equipment: '杠铃' },
  { id: 'ex-rdl-db', name: '哑铃罗马尼亚硬拉', aliases: ['哑铃硬拉'], muscle: '腿', equipment: '哑铃' },
  { id: 'ex-bulgarian', name: '保加利亚分腿蹲', aliases: ['分腿蹲', '单腿蹲'], muscle: '腿', equipment: '哑铃' },
  { id: 'ex-leg-ext', name: '坐姿腿屈伸', aliases: ['腿屈伸', '股四头肌'], muscle: '腿', equipment: '器械' },
  { id: 'ex-leg-curl', name: '俯卧/坐姿腿弯举', aliases: ['腿弯举', '腘绳肌'], muscle: '腿', equipment: '器械' },
  { id: 'ex-hip-thrust', name: '杠铃臀推', aliases: ['臀推', '臀桥'], muscle: '腿', equipment: '杠铃' },
  { id: 'ex-hack-squat', name: '哈克深蹲', aliases: ['器械深蹲'], muscle: '腿', equipment: '器械' },
  { id: 'ex-lunge', name: '哑铃箭步蹲', aliases: ['箭步蹲', '弓步蹲'], muscle: '腿', equipment: '哑铃' },
  { id: 'ex-calf-raise', name: '站姿提踵', aliases: ['提踵', '小腿'], muscle: '腿', equipment: '器械' },
  { id: 'ex-goblet-squat', name: '高脚杯深蹲', aliases: ['哑铃深蹲'], muscle: '腿', equipment: '哑铃' },

  // 肩
  { id: 'ex-ohp-bb', name: '站姿杠铃推举', aliases: ['推举', '过头推举', '军推'], muscle: '肩', equipment: '杠铃' },
  { id: 'ex-ohp-db', name: '坐姿哑铃推举', aliases: ['哑铃推举', '推肩'], muscle: '肩', equipment: '哑铃' },
  { id: 'ex-lat-raise', name: '哑铃侧平举', aliases: ['侧平举', '飞鸟侧平举'], muscle: '肩', equipment: '哑铃' },
  { id: 'ex-cable-lat', name: '绳索单臂侧平举', aliases: ['绳索侧平举'], muscle: '肩', equipment: '绳索' },
  { id: 'ex-face-pull', name: '绳索面拉', aliases: ['面拉', '脸拉'], muscle: '肩', equipment: '绳索' },
  { id: 'ex-rear-delt', name: '蝴蝶机反向飞鸟', aliases: ['反向飞鸟', '后束飞鸟'], muscle: '肩', equipment: '器械' },
  { id: 'ex-front-raise', name: '哑铃前平举', aliases: ['前平举'], muscle: '肩', equipment: '哑铃' },
  { id: 'ex-arnold-press', name: '阿诺德推举', aliases: ['阿诺德'], muscle: '肩', equipment: '哑铃' },
  { id: 'ex-shrug', name: '哑铃耸肩', aliases: ['耸肩', '斜方肌'], muscle: '肩', equipment: '哑铃' },

  // 手臂
  { id: 'ex-bb-curl', name: '杠铃弯举', aliases: ['曲杆弯举', '二头弯举'], muscle: '手臂', equipment: '杠铃' },
  { id: 'ex-db-curl', name: '哑铃交替弯举', aliases: ['哑铃弯举', '二头'], muscle: '手臂', equipment: '哑铃' },
  { id: 'ex-hammer-curl', name: '哑铃锤式弯举', aliases: ['锤式弯举'], muscle: '手臂', equipment: '哑铃' },
  { id: 'ex-preacher-curl', name: '牧师凳弯举', aliases: ['托臂弯举'], muscle: '手臂', equipment: '器械' },
  { id: 'ex-tricep-pushdown', name: '绳索三头下压', aliases: ['三头下压', '下压'], muscle: '手臂', equipment: '绳索' },
  { id: 'ex-overhead-ext', name: '绳索过头臂屈伸', aliases: ['过头臂屈伸', '颈后臂屈伸'], muscle: '手臂', equipment: '绳索' },
  { id: 'ex-skull-crusher', name: '仰卧杠铃臂屈伸', aliases: ['碎颅者'], muscle: '手臂', equipment: '杠铃' },
  { id: 'ex-bench-dip', name: '仰卧板凳臂屈伸', aliases: ['板凳臂屈伸'], muscle: '手臂', equipment: '自重', isBodyweight: true },

  // 核心
  { id: 'ex-plank', name: '平板支撑', aliases: ['平板'], muscle: '核心', equipment: '自重', isBodyweight: true },
  { id: 'ex-hanging-leg', name: '悬垂举腿', aliases: ['举腿', '卷腹举腿'], muscle: '核心', equipment: '自重', isBodyweight: true },
  { id: 'ex-cable-crunch', name: '跪姿绳索卷腹', aliases: ['绳索卷腹', '负重卷腹'], muscle: '核心', equipment: '绳索' },
  { id: 'ex-ab-wheel', name: '健腹轮', aliases: ['腹肌轮'], muscle: '核心', equipment: '自重', isBodyweight: true },
  { id: 'ex-crunch', name: '仰卧卷腹', aliases: ['卷腹'], muscle: '核心', equipment: '自重', isBodyweight: true },
  { id: 'ex-russian-twist', name: '俄罗斯转体', aliases: ['转体'], muscle: '核心', equipment: '自重', isBodyweight: true },

  // 有氧
  { id: 'ex-treadmill-walk', name: '爬坡快走', aliases: ['跑步机爬坡', '快走'], muscle: '有氧', equipment: '有氧器械', isCardio: true },
  { id: 'ex-running', name: '慢跑 / 跑步机', aliases: ['跑步', '慢跑'], muscle: '有氧', equipment: '有氧器械', isCardio: true },
  { id: 'ex-elliptical', name: '椭圆机', aliases: ['太空漫步机'], muscle: '有氧', equipment: '有氧器械', isCardio: true },
  { id: 'ex-bike', name: '动感单车 / 骑行', aliases: ['单车', '骑行'], muscle: '有氧', equipment: '有氧器械', isCardio: true },
  { id: 'ex-rower', name: '划船机', aliases: ['风阻划船机'], muscle: '有氧', equipment: '有氧器械', isCardio: true },
  { id: 'ex-jump-rope', name: '跳绳', aliases: ['有氧跳绳'], muscle: '有氧', equipment: '自重', isCardio: true },
  { id: 'ex-stairmaster', name: '楼梯机', aliases: ['爬楼机'], muscle: '有氧', equipment: '有氧器械', isCardio: true },
];
