import type { MuscleGroup, WarmupItem } from '../types';

/** 按训练部位组织的针对性热身与关节激活方案（离线零延迟） */
export const WARMUP_LIBRARY: Record<MuscleGroup, WarmupItem[]> = {
  胸: [
    { id: 'wu-chest-1', name: '肩绕环 + 弹力带绕肩', muscle: '胸', setsReps: '2×15 次', tip: '打开胸小肌与肩前束，避免卧推肩峰撞击' },
    { id: 'wu-chest-2', name: '弹力带/绳索外旋激活肩袖', muscle: '胸', setsReps: '2×12 次/侧', tip: '大臂贴紧躯干，稳定肩关节后囊' },
    { id: 'wu-chest-3', name: '空杆或轻重量渐进卧推', muscle: '胸', setsReps: '2×12 次', tip: '找沉肩收胛轨迹，重量用正式组的 40%→60%' },
  ],
  背: [
    { id: 'wu-back-1', name: '猫牛式胸椎灵活度', muscle: '背', setsReps: '2×10 次', tip: '充分伸展胸椎，避免划船时下背代偿' },
    { id: 'wu-back-2', name: '弹力带水平拉胸（Band Pull-Apart）', muscle: '背', setsReps: '2×15 次', tip: '激活中下斜方肌与菱形肌' },
    { id: 'wu-back-3', name: '肩胛下沉挂杠 / 轻重量高位下拉', muscle: '背', setsReps: '2×12 次', tip: '只动肩胛不动肘，建立背阔肌发力感' },
  ],
  腿: [
    { id: 'wu-leg-1', name: '动态髋关节环绕 + 世界最伟大拉伸', muscle: '腿', setsReps: '每侧 6–8 次', tip: '打开髋屈肌与内收肌，加深深蹲幅度' },
    { id: 'wu-leg-2', name: '踝关节背屈顶墙拉伸', muscle: '腿', setsReps: '每侧 12 次', tip: '改善脚踝活动度，防止深蹲脚跟离地' },
    { id: 'wu-leg-3', name: '徒手臀桥 + 自重深蹲', muscle: '腿', setsReps: '2×12 次', tip: '激活臀大肌，正式组前再做 1–2 组空杆热身' },
  ],
  肩: [
    { id: 'wu-sh-1', name: '弹力带招财猫（肩外旋）', muscle: '肩', setsReps: '2×15 次', tip: '重点保护冈下肌与小圆肌' },
    { id: 'wu-sh-2', name: '靠墙天使（Wall Slide）', muscle: '肩', setsReps: '2×10 次', tip: '背贴墙上下滑动，建立过头推举轨迹' },
    { id: 'wu-sh-3', name: '轻哑铃侧平举 + 面拉', muscle: '肩', setsReps: '2×15 次', tip: '用极轻重量充血，不要甩肩' },
  ],
  手臂: [
    { id: 'wu-arm-1', name: '手腕环绕 + 肘关节屈伸热身', muscle: '手臂', setsReps: '30 秒', tip: '润滑腕肘关节，减轻大重量弯举压力' },
    { id: 'wu-arm-2', name: '轻重量绳索弯举 + 下压超级组', muscle: '手臂', setsReps: '2×15 次', tip: '让二头和三头快速充血预热' },
  ],
  核心: [
    { id: 'wu-core-1', name: '死虫式（Dead Bug）', muscle: '核心', setsReps: '2×10 次/侧', tip: '下背紧贴地面，激活深层腹横肌' },
    { id: 'wu-core-2', name: '鸟狗式（Bird Dog）', muscle: '核心', setsReps: '2×8 次/侧', tip: '保持骨盆稳定，建立抗旋转控制' },
  ],
  有氧: [
    { id: 'wu-cardio-1', name: '关节环绕 + 原地高抬腿/开合跳', muscle: '有氧', setsReps: '2 分钟', tip: '温和拉升心率，润滑膝踝关节' },
    { id: 'wu-cardio-2', name: '低速慢走/慢踩过渡', muscle: '有氧', setsReps: '3–5 分钟', tip: '心率升至 110–120 bpm 后再进入目标配速' },
  ],
};

/** 根据选中的训练部位列表聚合去重的热身动作清单 */
export function getWarmupsForParts(parts: string[]): WarmupItem[] {
  const valid = parts.filter((p): p is MuscleGroup => p in WARMUP_LIBRARY);
  const out: WarmupItem[] = [];
  const seen = new Set<string>();
  for (const m of valid) {
    for (const item of WARMUP_LIBRARY[m]) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
  }
  return out;
}
